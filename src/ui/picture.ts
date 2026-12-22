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

/** The bytes a picture of a text may have; a larger one is drawn again as a JPEG (the server takes up to 8 MB). */
const PRINTED = 3 * 1024 * 1024;

/**
 * DC-36: a picture as the paper prints it: a PNG or a JPEG of at most 2,400 pixels a side, which is more than a printer
 * shows across the page. One that is already so is kept as it is; a GIF, a WebP, an SVG or a larger one is drawn once here.
 */
export async function printable(picture: Blob): Promise<{ blob: Blob; width: number; height: number }> {
  const svg = /svg/i.test(picture.type), kept = /^image\/(png|jpeg)$/.test(picture.type);
  let image: ImageBitmap | HTMLImageElement;
  try {
    image = svg ? await drawing(picture) : await createImageBitmap(picture);
  } catch {
    throw new Error("This browser cannot open that picture. Save it as a PNG or a JPEG and put it in again.");
  }
  const width = image instanceof HTMLImageElement ? image.naturalWidth || 1200 : image.width;
  const height = image instanceof HTMLImageElement ? image.naturalHeight || Math.round((width * image.height) / (image.width || 1)) || 900 : image.height;
  const long = Math.max(width, height);
  if (kept && long <= LONGEST_SIDE && picture.size <= PRINTED) return { blob: picture, width, height };
  // A drawing has no pixels of its own: it is drawn large enough for the page.
  const scale = svg ? LONGEST_SIDE / long : Math.min(1, LONGEST_SIDE / long);
  const canvas = document.createElement("canvas"), pen = canvas.getContext("2d")!;
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const draw = (type: string) => {
    pen.clearRect(0, 0, canvas.width, canvas.height);
    if (type === "image/jpeg") {
      pen.fillStyle = "#fff";
      pen.fillRect(0, 0, canvas.width, canvas.height);
    }
    pen.drawImage(image, 0, 0, canvas.width, canvas.height);
    return new Promise<Blob | null>((done) => canvas.toBlob(done, type, 0.92));
  };
  let blob = picture.type === "image/jpeg" ? null : await draw("image/png");
  if (!blob || blob.size > PRINTED) blob = await draw("image/jpeg");
  if (!blob) throw new Error("This picture could not be read. Save it as a PNG or a JPEG and put it in again.");
  return { blob, width: canvas.width, height: canvas.height };
}
async function drawing(picture: Blob): Promise<HTMLImageElement> {
  const at = URL.createObjectURL(picture), image = new Image();
  try {
    image.src = at;
    await image.decode();
    return image;
  } finally {
    URL.revokeObjectURL(at);
  }
}
