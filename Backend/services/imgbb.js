// Uploads listing photos to ImgBB (https://api.imgbb.com). This is the only
// module that talks to ImgBB, and the API key never leaves the server.

const UPLOAD_URL = "https://api.imgbb.com/1/upload";
const TIMEOUT_MS = 20_000;

// `status` is the HTTP status the API should answer with.
export class ImageUploadError extends Error {
    constructor(message, status, options) {
        super(message, options);
        this.name = "ImageUploadError";
        this.status = status;
    }
}

// Sends multipart/form-data with the `key` text field and the binary `image`
// file. `file` is a Multer memory file. Returns the public URL of the image.
export async function uploadImage(file) {
    const key = process.env.IMGBB_API_KEY;
    if (!key) {
        throw new ImageUploadError("Image uploads are not configured on the server", 503);
    }

    const form = new FormData();
    form.set("key", key);
    form.set("image", new Blob([file.buffer], { type: file.mimetype }), file.originalname || "upload");

    let res;
    let body;
    try {
        res = await fetch(UPLOAD_URL, {
            method: "POST",
            body: form,
            signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        body = await res.json();
    } catch (error) {
        throw new ImageUploadError("Could not reach the image host. Please try again.", 502, { cause: error });
    }

    const url = body?.data?.url;
    if (!res.ok || body?.success !== true || typeof url !== "string" || !url.startsWith("https://")) {
        const reason = String(body?.error?.message ?? "unexpected response").replaceAll(key, "***").slice(0, 200);
        throw new ImageUploadError(`The image host rejected the upload: ${reason}`, 502, {
            cause: new Error(`ImgBB HTTP ${res.status}, code ${body?.error?.code ?? "none"}`),
        });
    }
    return url;
}
