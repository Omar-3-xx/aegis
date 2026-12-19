const PICTURE = /\.(heic|heif|jpe?g|png|webp|gif)$/i;
const MAX_PICTURE = 4.5 * 1024 * 1024;
const LONGEST_SIDE = 2400;

/**
 * DC-26: a photograph goes to Claude as a JPEG of at most 2,400 pixels a side, made here in the browser: an iPhone
 * photo (HEIC) wherever this browser can open one, and a picture too large to send. A picture that is already small
 * enough, and every other file, is sent as it is. A picture this browser cannot open gives back a sentence.
 */
export async function asJpeg(file: File): Promise<File | string> {
  const picture = file.type.startsWith("image/") || PICTURE.test(file.name);
  if (!picture) return file;
  const heic = /hei[cf]/i.test(file.type) || /\.hei[cf]$/i.test(file.name);
  if (!heic && file.size <= MAX_PICTURE) return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, LONGEST_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.9));
    if (!blob) throw new Error("no picture");
    return new File([blob], file.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" });
  } catch {
    return heic
      ? "This browser cannot open an iPhone photo (HEIC). On the iPhone, share it as a JPEG (or choose Settings, Camera, Formats, Most Compatible), or open this page in Safari, and read it again."
      : "This browser could not open that picture. Save it as a JPEG or a PDF and read that.";
  }
}
