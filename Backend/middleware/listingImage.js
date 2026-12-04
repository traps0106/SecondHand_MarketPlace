import multer from "multer";
import { LISTING_LIMITS } from "../config/referenceData.js";

// Accepts an optional `image` file on multipart/form-data requests and puts it
// in req.file (held in memory, never written to disk). JSON requests pass
// through untouched.

const parse = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: LISTING_LIMITS.imageMaxBytes, files: 1, fields: 20, fieldSize: 20 * 1024 },
}).single("image");

// The file's first bytes decide its type; the client's MIME type is not trusted.
function isSupportedImage(b) {
    const ascii = (start, end) => b.toString("latin1", start, end);
    return (
        (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) || // JPEG
        ascii(0, 8) === "\x89PNG\r\n\x1a\n" ||
        (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP")
    );
}

const reject = (res, status, message) =>
    res.status(status).json({ error: message, details: { image: message } });

export function listingImage(req, res, next) {
    parse(req, res, (error) => {
        if (error) {
            if (error.code === "LIMIT_FILE_SIZE") {
                const mb = LISTING_LIMITS.imageMaxBytes / (1024 * 1024);
                return reject(res, 413, `Image must be ${mb} MB or smaller`);
            }
            return reject(res, 400, "Upload a single file in the \"image\" field");
        }
        // The photo is optional, but an `image` sent as text is a client mistake.
        if (req.body && "image" in req.body) return reject(res, 400, "\"image\" must be a file, not text");
        if (req.file && !req.file.size) return reject(res, 400, "The image file is empty");
        if (req.file && !isSupportedImage(req.file.buffer)) {
            return reject(res, 400, "Image must be a JPEG, PNG or WebP file");
        }
        next();
    });
}
