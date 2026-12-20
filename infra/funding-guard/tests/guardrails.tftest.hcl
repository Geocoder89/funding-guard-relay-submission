mock_provider "aws" {}

variables {
  # Synthetic mock-provider values only. No AWS account or DNS lookup is performed.
  account_id         = "000000000000"
  region             = "us-east-1"
  deployment_id      = "offline-test"
  availability_zone  = "us-east-1a"
  ami_id             = "ami-00000000000000000"
  domain             = "offline.invalid"
  deadline           = "2030-01-01T00:00:00Z"
  app_image_digest   = "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
  proxy_image_digest = "sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
  github_repository  = "example-owner/funding-guard-example"
  github_environment = "offline-test"
}
run "initial_host_has_no_live_or_automation_access" {
  command = plan
  override_resource {
    target          = aws_ecr_repository.image["app"]
    override_during = plan
    values          = { arn = "arn:aws:ecr:us-east-1:000000000000:repository/funding-guard-offline-test/app" }
  }
  override_resource {
    target          = aws_ecr_repository.image["proxy"]
    override_during = plan
    values          = { arn = "arn:aws:ecr:us-east-1:000000000000:repository/funding-guard-offline-test/proxy" }
  }
  override_resource {
    target          = aws_subnet.public
    override_during = plan
    values          = { id = "subnet-00000000000000000" }
  }
  override_resource {
    target          = aws_instance.host
    override_during = plan
    values          = { id = "i-00000000000000000" }
  }
  override_resource {
    target          = aws_eip.host
    override_during = plan
    values          = { id = "eipalloc-00000000000000000" }
  }
  assert {
    condition = jsondecode(aws_iam_role.future_inference.assume_role_policy) == {
      Version = "2012-10-17"
      Statement = [{
        Effect    = "Deny"
        Principal = { AWS = "arn:aws:iam::${var.account_id}:root" }
        Action    = "sts:AssumeRole"
      }]
    }
    error_message = "Disabled trust must use the exact deployment account principal in its sole Deny statement."
  }
  assert {
    condition = (
      length(aws_iam_role.automation) == 0 &&
      length(aws_iam_role_policy.governed_inference) == 0 &&
      length(aws_iam_role_policy.host_inference_session) == 0 &&
      alltrue(flatten([for statement in jsondecode(aws_iam_role_policy.host.policy).Statement : [for action in statement.Action :
        !startswith(lower(action), "bedrock:") && !startswith(lower(action), "sts:")
      ]]))
    )
    error_message = "Disabled inference must grant neither Bedrock nor STS access and must leave OIDC absent."
  }
  assert {
    condition     = aws_instance.host.instance_type == "t4g.small" && aws_instance.host.credit_specification[0].cpu_credits == "standard" && aws_instance.host.metadata_options[0].http_tokens == "required" && aws_instance.host.metadata_options[0].http_put_response_hop_limit == 1 && aws_instance.host.metadata_options[0].http_protocol_ipv6 == "disabled"
    error_message = "Host sizing, CPU mode or IMDS safeguards changed."
  }
  assert {
    condition     = aws_instance.host.root_block_device[0].encrypted && aws_instance.host.root_block_device[0].volume_size == 12 && aws_ebs_volume.database.encrypted && aws_ebs_volume.database.size == 16
    error_message = "Encrypted root and DB volume sizes must remain explicit."
  }
  assert {
    condition     = toset([for rule in aws_vpc_security_group_ingress_rule.web : rule.from_port]) == toset([80, 443]) && alltrue([for rule in aws_vpc_security_group_ingress_rule.web : rule.ip_protocol == "tcp"])
    error_message = "Only HTTP and HTTPS may be public."
  }
  assert {
    condition = (
      !aws_subnet.public.map_public_ip_on_launch &&
      aws_instance.host.subnet_id == aws_subnet.public.id &&
      aws_eip.host.domain == "vpc" &&
      aws_eip_association.host.allocation_id == aws_eip.host.id &&
      aws_eip_association.host.instance_id == aws_instance.host.id &&
      !aws_eip_association.host.allow_reassociation
    )
    error_message = "The host must use the subnet with public IPv4 auto-assignment disabled and its separately managed VPC Elastic IP."
  }
  assert {
    condition     = alltrue([for repository in aws_ecr_repository.image : repository.image_tag_mutability == "IMMUTABLE" && !repository.force_delete]) && aws_cloudwatch_log_group.project.retention_in_days == 7
    error_message = "Project images require immutable tags and bounded project logs."
  }
}
run "automation_uses_exact_environment_subject" {
  command = plan
  variables {
    github_oidc_provider_arn = "arn:aws:iam::000000000000:oidc-provider/token.actions.githubusercontent.com"
  }
  assert {
    condition     = jsondecode(aws_iam_role.automation[0].assume_role_policy).Statement[0].Condition.StringEquals["token.actions.githubusercontent.com:sub"] == "repo:example-owner/funding-guard-example:environment:offline-test"
    error_message = "Automation trust must be tied to the exact approval environment and repository."
  }
}

run "separately_approved_exact_inference_role" {
  command = plan
  variables {
    verified_live_iam = {
      destination_regions = ["us-west-2"]
      review_reference    = "synthetic-static-only"
    }
  }
  assert {
    condition     = length(aws_iam_role_policy.governed_inference) == 1 && length(aws_iam_role_policy.host_inference_session) == 1
    error_message = "Only explicitly supplied, separately verified destination configuration may prepare the attachment."
  }
  assert {
    condition = (
      jsondecode(aws_iam_role_policy.governed_inference[0].policy).Statement[0].Action == ["bedrock:InvokeModel"] &&
      jsondecode(aws_iam_role_policy.governed_inference[0].policy).Statement[1].Condition.StringEquals["bedrock:InferenceProfileArn"] == local.approved_profile &&
      alltrue([for arn in jsondecode(aws_iam_role_policy.governed_inference[0].policy).Statement[1].Resource : !strcontains(arn, "*")])
    )
    error_message = "Only approved direct Converse permissions and the exact profile condition may be generated."
  }
}

run "repository_only_bootstrap" {
  command = plan
  plan_options {
    target = [aws_ecr_repository.image]
  }
  variables {
    app_image_digest   = null
    proxy_image_digest = null
  }
  assert {
    condition = (
      toset(keys(aws_ecr_repository.image)) == toset(["app", "proxy"]) &&
      alltrue([for repository in aws_ecr_repository.image : repository.image_tag_mutability == "IMMUTABLE"])
    )
    error_message = "Repository-only bootstrap must plan both immutable repositories and accept absent release digests."
  }
}
run "bootstrap_has_no_release_images" {
  command = plan
  plan_options {
    target = [aws_ecr_repository.image, data.aws_ecr_image.release]
  }
  variables {
    app_image_digest   = null
    proxy_image_digest = null
  }
  assert {
    condition     = length(data.aws_ecr_image.release) == 0 && output.image_references == null
    error_message = "Absent digests must resolve zero registry images and emit no release reference."
  }
}
run "partial_digest_pair_is_rejected" {
  command = plan
  variables {
    proxy_image_digest = null
  }
  expect_failures = [var.app_image_digest]
}
run "untargeted_bootstrap_cannot_plan_host" {
  command = plan
  variables {
    app_image_digest   = null
    proxy_image_digest = null
  }
  expect_failures = [aws_instance.host]
}
run "release_ready_has_approved_references" {
  command = plan
  override_resource {
    target          = aws_ecr_repository.image["app"]
    override_during = plan
    values          = { repository_url = "000000000000.dkr.ecr.us-east-1.amazonaws.com/offline-test/app" }
  }
  override_resource {
    target          = aws_ecr_repository.image["proxy"]
    override_during = plan
    values          = { repository_url = "000000000000.dkr.ecr.us-east-1.amazonaws.com/offline-test/proxy" }
  }
  assert {
    condition = output.image_references == {
      app   = "000000000000.dkr.ecr.us-east-1.amazonaws.com/offline-test/app@${var.app_image_digest}"
      proxy = "000000000000.dkr.ecr.us-east-1.amazonaws.com/offline-test/proxy@${var.proxy_image_digest}"
    }
    error_message = "The release-ready plan must publish both exact registry digest references."
  }
}
