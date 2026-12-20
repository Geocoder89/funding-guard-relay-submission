output "public_ipv4" {
  value = aws_eip.host.public_ip
}
output "instance_id" {
  value = aws_instance.host.id
}
output "database_volume_id" {
  value = aws_ebs_volume.database.id
}
output "release_document" {
  value = aws_ssm_document.release.name
}
output "image_references" {
  value = var.app_image_digest == null || var.proxy_image_digest == null ? null : {
    for key, release in data.aws_ecr_image.release : key => "${aws_ecr_repository.image[key].repository_url}@${release.image_digest}"
  }
}
output "https_origin" {
  value = "https://${var.domain}"
}

output "repository_urls" {
  value = { for key, repository in aws_ecr_repository.image : key => repository.repository_url }
}
