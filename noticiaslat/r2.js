const fs = require('fs');
const path = require('path');
const { S3Client, PutObjectCommand } = require('@aws-sdk/client-s3');
const { ROOT } = require('./paths');

let override = null;
let client = null;

function configured() {
    return Boolean(
        process.env.R2_ACCOUNT_ID
        && process.env.R2_ACCESS_KEY
        && process.env.R2_SECRET_KEY
        && process.env.R2_BUCKET_NAME
        && process.env.R2_PUBLIC_DOMAIN
    );
}

function s3() {
    if (!client) {
        client = new S3Client({
            region: 'auto',
            endpoint: `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
            credentials: {
                accessKeyId: process.env.R2_ACCESS_KEY,
                secretAccessKey: process.env.R2_SECRET_KEY
            }
        });
    }
    return client;
}

function publicUrl(key) {
    const domain = String(process.env.R2_PUBLIC_DOMAIN || '').replace(/\/$/, '');
    const encoded = key.split('/').map((part) => encodeURIComponent(part)).join('/');
    return `${domain}/${encoded}`;
}

function setStoreForTests(fn) {
    override = fn;
}

async function putLocal(key, body) {
    const dest = path.join(ROOT, 'objects', ...key.split('/'));
    await fs.promises.mkdir(path.dirname(dest), { recursive: true });
    await fs.promises.writeFile(dest, body);
    return { key, url: null, storage: 'local' };
}

async function putR2(key, body, contentType) {
    let last = null;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
        try {
            await s3().send(new PutObjectCommand({
                Bucket: process.env.R2_BUCKET_NAME,
                Key: key,
                Body: body,
                ContentType: contentType || 'application/octet-stream'
            }));
            return { key, url: publicUrl(key), storage: 'r2' };
        } catch (error) {
            last = error;
            await new Promise((resolve) => setTimeout(resolve, 400 * attempt));
        }
    }
    throw last;
}

async function storeObject({ key, body, contentType }) {
    if (override) return override({ key, body, contentType });
    if (!configured()) return putLocal(key, body);
    return putR2(key, body, contentType);
}

module.exports = { configured, storeObject, publicUrl, setStoreForTests };
