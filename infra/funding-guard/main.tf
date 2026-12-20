provider "aws" {
  region              = var.region
  allowed_account_ids = [var.account_id]
  default_tags {
    tags = local.tags
  }
}
locals {
  name = "funding-guard-${var.deployment_id}"
  tags = {
    Project    = "FundingGuard"
    Deployment = var.deployment_id
    ExpiresUTC = var.deadline
    ManagedBy  = "Terraform"
  }
  repositories = toset(["app", "proxy"])
  namespace    = "FundingGuard/${var.deployment_id}"
}
resource "aws_vpc" "project" {
  cidr_block           = "10.73.0.0/24"
  enable_dns_support   = true
  enable_dns_hostnames = true
  tags                 = { Name = local.name }
}
resource "aws_subnet" "public" {
  vpc_id                  = aws_vpc.project.id
  availability_zone       = var.availability_zone
  cidr_block              = "10.73.0.0/26"
  map_public_ip_on_launch = false
  tags                    = { Name = local.name }
}
resource "aws_internet_gateway" "project" {
  vpc_id = aws_vpc.project.id
  tags   = { Name = local.name }
}
resource "aws_route_table" "public" {
  vpc_id = aws_vpc.project.id
  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.project.id
  }
  tags = { Name = local.name }
}
resource "aws_route_table_association" "public" {
  subnet_id      = aws_subnet.public.id
  route_table_id = aws_route_table.public.id
}
resource "aws_security_group" "host" {
  name        = local.name
  description = "Funding Guard HTTPS and HTTP certificate validation; SSM only for administration"
  vpc_id      = aws_vpc.project.id
}
resource "aws_vpc_security_group_ingress_rule" "web" {
  for_each          = toset(["80", "443"])
  security_group_id = aws_security_group.host.id
  ip_protocol       = "tcp"
  cidr_ipv4         = "0.0.0.0/0"
  from_port         = tonumber(each.value)
  to_port           = tonumber(each.value)
}
resource "aws_vpc_security_group_egress_rule" "https" {
  security_group_id = aws_security_group.host.id
  ip_protocol       = "tcp"
  cidr_ipv4         = "0.0.0.0/0"
  from_port         = 443
  to_port           = 443
}
resource "aws_instance" "host" {
  depends_on = [data.aws_ecr_image.release]
  lifecycle {
    precondition {
      condition     = var.app_image_digest != null && var.proxy_image_digest != null
      error_message = "Host planning requires the approved registry digest pair. Target only aws_ecr_repository.image for repository bootstrap."
    }
  }
  ami                    = var.ami_id
  instance_type          = "t4g.small"
  subnet_id              = aws_subnet.public.id
  vpc_security_group_ids = [aws_security_group.host.id]
  iam_instance_profile   = aws_iam_instance_profile.host.name
  monitoring             = false
  credit_specification {
    cpu_credits = "standard"
  }
  metadata_options {
    http_endpoint               = "enabled"
    http_tokens                 = "required"
    http_put_response_hop_limit = 1
    http_protocol_ipv6          = "disabled"
    instance_metadata_tags      = "disabled"
  }
  root_block_device {
    volume_type           = "gp3"
    volume_size           = 12
    encrypted             = true
    delete_on_termination = true
    tags                  = merge(local.tags, { Name = "${local.name}-root" })
  }
  tags = { Name = local.name }
}
resource "aws_eip" "host" {
  domain = "vpc"
  tags   = { Name = local.name }
}
resource "aws_eip_association" "host" {
  allocation_id       = aws_eip.host.id
  instance_id         = aws_instance.host.id
  allow_reassociation = false
  depends_on          = [aws_internet_gateway.project]
}
resource "aws_ebs_volume" "database" {
  availability_zone = var.availability_zone
  size              = 16
  type              = "gp3"
  encrypted         = true
  tags              = { Name = "${local.name}-database", DataClass = "Synthetic" }
  lifecycle {
    prevent_destroy = true
  }
}
resource "aws_volume_attachment" "database" {
  device_name  = "/dev/sdf"
  volume_id    = aws_ebs_volume.database.id
  instance_id  = aws_instance.host.id
  force_detach = false
}
resource "aws_ecr_repository" "image" {
  for_each             = local.repositories
  name                 = "${local.name}/${each.key}"
  image_tag_mutability = "IMMUTABLE"
  force_delete         = false
  image_scanning_configuration {
    scan_on_push = true
  }
}
data "aws_ecr_image" "release" {
  for_each = var.app_image_digest == null || var.proxy_image_digest == null ? {} : {
    app   = var.app_image_digest
    proxy = var.proxy_image_digest
  }
  registry_id     = var.account_id
  repository_name = aws_ecr_repository.image[each.key].name
  image_digest    = each.value
}
resource "aws_ecr_lifecycle_policy" "image" {
  for_each   = aws_ecr_repository.image
  repository = each.value.name
  # Tagged deploy/rollback images are explicitly inventoried by the owner.
  policy = jsonencode({ rules = [{
    rulePriority = 1
    description  = "Expire untagged project layers after seven days"
    selection    = { tagStatus = "untagged", countType = "sinceImagePushed", countUnit = "days", countNumber = 7 }
    action       = { type = "expire" }
  }] })
}
resource "aws_cloudwatch_log_group" "project" {
  name              = "/funding-guard/${var.deployment_id}/host"
  retention_in_days = 7
}
resource "aws_cloudwatch_metric_alarm" "health" {
  for_each = {
    DiskUsedPercent    = { threshold = 80, operator = "GreaterThanOrEqualToThreshold" }
    MemoryUsedPercent  = { threshold = 85, operator = "GreaterThanOrEqualToThreshold" }
    InferenceSuspended = { threshold = 1, operator = "GreaterThanOrEqualToThreshold" }
    CPUCreditBalance   = { threshold = 8, operator = "LessThanOrEqualToThreshold" }
  }
  alarm_name          = "${local.name}-${each.key}"
  namespace           = each.key == "CPUCreditBalance" ? "AWS/EC2" : local.namespace
  metric_name         = each.key
  dimensions          = { InstanceId = aws_instance.host.id }
  comparison_operator = each.value.operator
  evaluation_periods  = 2
  period              = 300
  statistic           = each.key == "CPUCreditBalance" ? "Minimum" : "Maximum"
  threshold           = each.value.threshold
  treat_missing_data  = "breaching"
}
