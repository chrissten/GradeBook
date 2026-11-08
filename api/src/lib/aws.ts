import { S3Client } from "@aws-sdk/client-s3";
import { SESv2Client } from "@aws-sdk/client-sesv2";
import { env } from "../env.js";

// Both clients find their credentials the standard way (AWS_PROFILE, or the
// AWS_ACCESS_KEY_ID pair), so nothing secret passes through this app's own config.
export const s3 = new S3Client({ region: env.AWS_REGION });
export const ses = new SESv2Client({ region: env.AWS_REGION });
