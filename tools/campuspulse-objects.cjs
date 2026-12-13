/* eslint-disable @typescript-eslint/no-require-imports -- deployed standalone, resolves the release SDK via NODE_PATH */
// Snapshot the logical bucket, independent of Garage's live metadata files.
const { S3Client, ListObjectsV2Command, GetObjectCommand } = require("@aws-sdk/client-s3");
const fs = require("node:fs");
const { createHash } = require("node:crypto");
const { pipeline } = require("node:stream/promises");
const { S3_ENDPOINT: endpoint, S3_REGION: region, S3_BUCKET: Bucket, S3_ACCESS_KEY: accessKeyId, S3_SECRET_KEY: secretAccessKey } = process.env;
const client = new S3Client({ endpoint, region: region || "us-east-1", credentials: { accessKeyId, secretAccessKey }, forcePathStyle: true });
async function main() {
  if (!endpoint || !Bucket) throw Error("Storage not configured");
  const required = new Set(JSON.parse(fs.readFileSync("keys.json","utf8")));
  const objects = [];
  fs.mkdirSync("objects", {mode: 0o700});
  let token;
  do {
    const page = await client.send(new ListObjectsV2Command({Bucket, ContinuationToken: token}));
    for (const item of page.Contents || []) {
      const Key = item.Key;
      const name = createHash("sha256").update(Key).digest("hex");
      const path = "objects/" + name;
      const response = await client.send(new GetObjectCommand({Bucket, Key, IfMatch: item.ETag}));
      const hash = createHash("sha256");
      response.Body.on("data", chunk => hash.update(chunk));
      await pipeline(response.Body, fs.createWriteStream(path,{flags:"wx",mode:0o600}));
      const digest = hash.digest("hex");
      const check = createHash("sha256");
      for await (const chunk of fs.createReadStream(path)) check.update(chunk);
      if (check.digest("hex") !== digest || fs.statSync(path).size !== item.Size) throw Error("Object mismatch");
      required.delete(Key);
      objects.push({Key,path,size:item.Size,contentType:response.ContentType,sha256:digest});
    }
    token = page.NextContinuationToken;
    if (page.IsTruncated && !token) throw Error("Missing page cursor");
  } while (token);
  if(required.size) throw Error("Missing dataset objects: " + required.size);
  fs.writeFileSync("objects.json",JSON.stringify(objects));
  console.log("Verified objects:",objects.length);
}
main().catch(e=>{ console.error(e.name, e.$metadata?.httpStatusCode ?? "Snapshot failure"); process.exitCode=1; });
