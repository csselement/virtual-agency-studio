import sharp from "sharp";
import type { PhotographyProfileRecord } from "./profiles";

function exifDate(value: Date) {
  return value.toISOString().replace(/[-:]/g, "").replace("T", " ").slice(0, 15).replace(/^(\d{8}) (\d{6})$/, (_, date, time) =>
    `${date.slice(0, 4)}:${date.slice(4, 6)}:${date.slice(6, 8)} ${time.slice(0, 2)}:${time.slice(2, 4)}:${time.slice(4, 6)}`
  );
}

function escapeXml(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&apos;");
}

function rational(value: number, denominator = 10) {
  return `${Math.round(value * denominator)}/${denominator}`;
}

function simulationComment(profile: PhotographyProfileRecord) {
  const make = profile.exif.make.trim();
  const model = profile.exif.model.trim();
  const camera = model.toLocaleLowerCase().startsWith(make.toLocaleLowerCase()) ? model : `${make} ${model}`;
  const name = profile.name.trim();
  const versionedName = new RegExp(`\\bv${profile.version}$`, "i").test(name) ? name : `${name} v${profile.version}`;
  return `VAS camera simulation: ${camera}; profile ${versionedName}; synthetic image.`;
}

export interface ArchivalMetadataInput {
  profile: PhotographyProfileRecord;
  narrativeAt?: string | null;
  generatedAt?: string | null;
  assetId?: string | null;
  characterId?: string | null;
  promptRecipeId?: string | null;
}

export async function createArchivalDerivative(buffer: Buffer, input: ArchivalMetadataInput) {
  const { profile } = input;
  const captureDate = input.narrativeAt ? new Date(input.narrativeAt) : input.generatedAt ? new Date(input.generatedAt) : new Date();
  const digitizedDate = input.generatedAt ? new Date(input.generatedAt) : new Date();
  const userComment = simulationComment(profile);
  const xmp = `<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
  <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
    <rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:vas="https://virtual-agency.studio/ns/1.0/"
      vas:CameraSimulation="true"
      vas:PhotographyProfileId="${escapeXml(profile.id)}"
      vas:PhotographyProfileVersion="${profile.version}"
      vas:AssetId="${escapeXml(input.assetId ?? "pending")}" 
      vas:CharacterId="${escapeXml(input.characterId ?? "")}" 
      vas:PromptRecipeId="${escapeXml(input.promptRecipeId ?? "")}">
      <dc:description><rdf:Alt><rdf:li xml:lang="x-default">${escapeXml(profile.exif.imageDescription)}</rdf:li></rdf:Alt></dc:description>
      <xmp:CreatorTool>${escapeXml(profile.exif.software)}</xmp:CreatorTool>
    </rdf:Description>
  </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>`;
  const exif = {
    IFD0: {
      Make: profile.exif.make,
      Model: profile.exif.model,
      Software: profile.exif.software,
      Artist: profile.exif.artist,
      ImageDescription: profile.exif.imageDescription,
      Copyright: profile.exif.rights,
      DateTime: exifDate(digitizedDate)
    },
    IFD2: {
      DateTimeOriginal: exifDate(captureDate),
      DateTimeDigitized: exifDate(digitizedDate),
      ExposureTime: profile.capture.shutterSpeed,
      FNumber: rational(profile.capture.aperture),
      ISOSpeedRatings: String(profile.capture.iso),
      FocalLength: rational(profile.capture.focalLengthMm, 1),
      LensModel: profile.exif.lensModel,
      UserComment: userComment
    }
  };
  const output = await sharp(buffer)
    .rotate()
    .toColourspace("srgb")
    .jpeg({ quality: profile.finish.jpegQuality, chromaSubsampling: "4:4:4", progressive: false })
    .withExif(exif)
    .withXmp(xmp)
    .withDensity(300)
    .toBuffer();
  return {
    buffer: output,
    mimeType: "image/jpeg",
    extension: "jpg",
    exif,
    xmp,
    simulation: true,
    captureDate: captureDate.toISOString(),
    digitizedDate: digitizedDate.toISOString()
  };
}
