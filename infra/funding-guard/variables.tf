variable "account_id" {
  type = string
  validation {
    condition     = can(regex("^[0-9]{12}$", var.account_id))
    error_message = "Use the independently approved 12-digit AWS account ID."
  }
}
variable "region" {
  type = string
  validation {
    condition     = var.region == "us-east-1"
    error_message = "This reviewed deployment supports us-east-1 only."
  }
}
variable "deployment_id" {
  type = string
  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{2,20}$", var.deployment_id))
    error_message = "Supply a project-specific deployment identifier."
  }
}
variable "availability_zone" {
  type = string
  validation {
    condition     = can(regex("^us-east-1[a-z]$", var.availability_zone))
    error_message = "Supply an approved us-east-1 availability zone."
  }
}
variable "ami_id" {
  type = string
  validation {
    condition     = can(regex("^ami-[0-9a-f]{17}$", var.ami_id))
    error_message = "Supply the exact independently verified Amazon Linux ARM64 AMI."
  }
}
variable "domain" {
  type = string
  validation {
    condition     = can(regex("^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$", var.domain)) && length(var.domain) <= 253
    error_message = "Supply a canonical lowercase hostname whose DNS the owner controls."
  }
}
variable "deadline" {
  type = string
  validation {
    condition     = can(regex("^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}Z$", var.deadline)) && can(formatdate("YYYY", var.deadline))
    error_message = "Set the approved UTC deployment end."
  }
}
variable "app_image_digest" {
  type    = string
  default = null
  validation {
    condition     = var.app_image_digest == null || can(regex("^sha256:[a-f0-9]{64}$", var.app_image_digest))
    error_message = "Use an immutable app image digest."
  }
  validation {
    condition     = (var.app_image_digest == null) == (var.proxy_image_digest == null)
    error_message = "Supply both release image digests or neither for ECR bootstrap."
  }
}
variable "proxy_image_digest" {
  type    = string
  default = null
  validation {
    condition     = var.proxy_image_digest == null || can(regex("^sha256:[a-f0-9]{64}$", var.proxy_image_digest))
    error_message = "Use an immutable proxy image digest."
  }
}
variable "github_oidc_provider_arn" {
  type        = string
  default     = null
  description = "Existing owner-approved account OIDC provider. Null creates no automation role."
}
variable "github_repository" {
  type        = string
  description = "Exact reviewed GitHub owner/repository, with case preserved."
  validation {
    condition     = can(regex("^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$", var.github_repository))
    error_message = "A literal owner/repository is required."
  }
}
variable "github_environment" {
  type        = string
  description = "Exact existing approved production environment."
  validation {
    condition     = can(regex("^[a-zA-Z0-9_-]{1,64}$", var.github_environment))
    error_message = "Supply an explicit deployment environment name."
  }
}

variable "verified_live_iam" {
  description = "Separate owner-approved activation only. Null leaves all live permissions and trust disabled."
  type = object({
    destination_regions = set(string)
    review_reference    = string
  })
  default = null
  validation {
    condition = var.verified_live_iam == null ? true : (
      length(var.verified_live_iam.destination_regions) > 0 &&
      alltrue([for region in var.verified_live_iam.destination_regions : can(regex("^us-(east|west)-[0-9]$", region))]) &&
      can(regex("^[A-Za-z0-9_-]{1,80}$", var.verified_live_iam.review_reference))
    )
    error_message = "Supply the independently verified full US destination set and owner review reference."
  }
}
