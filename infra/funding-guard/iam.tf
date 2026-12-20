resource "aws_iam_role" "host" {
  name               = "${local.name}-host"
  assume_role_policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Principal = { Service = "ec2.amazonaws.com" }, Action = "sts:AssumeRole" }] })
}
resource "aws_iam_instance_profile" "host" {
  name = "${local.name}-host"
  role = aws_iam_role.host.name
}
locals {
  registry_auth = { Effect = "Allow", Action = ["ecr:GetAuthorizationToken"], Resource = "*" }
  repository_read = {
    Effect   = "Allow"
    Action   = ["ecr:BatchCheckLayerAvailability", "ecr:BatchGetImage", "ecr:GetDownloadUrlForLayer"]
    Resource = [for repo in aws_ecr_repository.image : repo.arn]
  }
}
resource "aws_iam_role_policy" "host" {
  name = "project-host"
  role = aws_iam_role.host.id
  policy = jsonencode({ Version = "2012-10-17", Statement = [
    local.registry_auth,
    local.repository_read,
    { Effect = "Allow", Action = [
      "ssm:UpdateInstanceInformation",
      "ssmmessages:CreateControlChannel", "ssmmessages:CreateDataChannel",
      "ssmmessages:OpenControlChannel", "ssmmessages:OpenDataChannel"
    ], Resource = "*" },
    { Effect = "Allow", Action = ["logs:CreateLogStream", "logs:PutLogEvents"],
    Resource = "arn:aws:logs:${var.region}:${var.account_id}:log-group:${aws_cloudwatch_log_group.project.name}:log-stream:*" },
    { Effect = "Allow", Action = ["cloudwatch:PutMetricData"], Resource = "*",
    Condition = { StringEquals = { "cloudwatch:namespace" = local.namespace } } }
  ] })
}
resource "aws_iam_role" "future_inference" {
  name                 = "${local.name}-inference-disabled"
  max_session_duration = 3600
  # IAM role trust requires a valid principal. Deny the deployment account and grant trust to nobody.
  assume_role_policy = var.verified_live_iam == null ? jsonencode({
    Version = "2012-10-17", Statement = [{
      Effect = "Deny", Principal = { AWS = "arn:aws:iam::${var.account_id}:root" }, Action = "sts:AssumeRole"
    }]
    }) : jsonencode({
    Version = "2012-10-17", Statement = [{
      Effect = "Allow", Principal = { AWS = aws_iam_role.host.arn }, Action = "sts:AssumeRole"
    }]
  })
}
locals {
  approved_profile   = "arn:aws:bedrock:us-east-1:${var.account_id}:inference-profile/us.anthropic.claude-haiku-4-5-20251001-v1:0"
  foundation_regions = var.verified_live_iam == null ? toset([]) : setunion(toset(["us-east-1"]), var.verified_live_iam.destination_regions)
}
resource "aws_iam_role_policy" "governed_inference" {
  count = var.verified_live_iam == null ? 0 : 1
  name  = "approved-geographic-converse-only"
  role  = aws_iam_role.future_inference.id
  policy = jsonencode({
    Version = "2012-10-17", Statement = [
      {
        Effect    = "Allow", Action = ["bedrock:InvokeModel"], Resource = [local.approved_profile],
        Condition = { StringEquals = { "aws:RequestedRegion" = "us-east-1" } }
      },
      {
        Effect    = "Allow", Action = ["bedrock:InvokeModel"],
        Resource  = [for region in local.foundation_regions : "arn:aws:bedrock:${region}::foundation-model/anthropic.claude-haiku-4-5-20251001-v1:0"],
        Condition = { StringEquals = { "bedrock:InferenceProfileArn" = local.approved_profile } }
      }
    ]
  })
}
resource "aws_iam_role_policy" "host_inference_session" {
  count = var.verified_live_iam == null ? 0 : 1
  name  = "assume-only-project-inference-role"
  role  = aws_iam_role.host.id
  policy = jsonencode({
    Version = "2012-10-17", Statement = [{
      Effect    = "Allow", Action = ["sts:AssumeRole"], Resource = [aws_iam_role.future_inference.arn],
      Condition = { StringEquals = { "sts:RoleSessionName" = "funding-guard-host" } }
    }]
  })
}
resource "aws_ssm_document" "release" {
  name            = "${local.name}-release"
  document_type   = "Command"
  document_format = "JSON"
  content = jsonencode({
    schemaVersion = "2.2"
    description   = "Activate an already staged project release by immutable image digest"
    parameters = {
      AppDigest   = { type = "String", allowedPattern = "^sha256:[a-f0-9]{64}$", interpolationType = "ENV_VAR" }
      ProxyDigest = { type = "String", allowedPattern = "^sha256:[a-f0-9]{64}$", interpolationType = "ENV_VAR" }
    }
    mainSteps = [{
      action = "aws:runShellScript"
      name   = "activateReviewedImages"
      inputs = {
        timeoutSeconds = "180"
        runCommand     = ["/opt/funding-guard/bin/release activate \"$SSM_AppDigest\" \"$SSM_ProxyDigest\""]
      }
    }]
  })
}
resource "aws_iam_role" "automation" {
  count = var.github_oidc_provider_arn == null ? 0 : 1
  name  = "${local.name}-approved-release"
  assume_role_policy = jsonencode({ Version = "2012-10-17", Statement = [{
    Effect    = "Allow",
    Principal = { Federated = var.github_oidc_provider_arn },
    Action    = "sts:AssumeRoleWithWebIdentity",
    Condition = { StringEquals = {
      "token.actions.githubusercontent.com:aud" = "sts.amazonaws.com"
      "token.actions.githubusercontent.com:sub" = "repo:${var.github_repository}:environment:${var.github_environment}"
    } }
  }] })
  lifecycle {
    precondition {
      condition     = var.github_oidc_provider_arn == "arn:aws:iam::${var.account_id}:oidc-provider/token.actions.githubusercontent.com"
      error_message = "Use the existing exact GitHub OIDC provider in the approved account."
    }
  }
}
resource "aws_iam_role_policy" "automation" {
  count = length(aws_iam_role.automation)
  name  = "approved-release"
  role  = aws_iam_role.automation[0].id
  policy = jsonencode({ Version = "2012-10-17", Statement = [
    local.registry_auth,
    local.repository_read,
    { Effect = "Allow", Action = [
      "ecr:InitiateLayerUpload", "ecr:UploadLayerPart", "ecr:CompleteLayerUpload", "ecr:PutImage", "ecr:DescribeImages"
    ], Resource = [for repository in aws_ecr_repository.image : repository.arn] },
    { Effect = "Allow", Action = ["ssm:SendCommand"],
    Resource = "arn:aws:ssm:${var.region}:${var.account_id}:document/${aws_ssm_document.release.name}" },
    { Effect   = "Allow", Action = ["ssm:SendCommand"],
      Resource = aws_instance.host.arn,
    Condition = { StringEquals = { "ssm:resourceTag/Deployment" = var.deployment_id, "ssm:resourceTag/Project" = "FundingGuard" } } }
  ] })
}
