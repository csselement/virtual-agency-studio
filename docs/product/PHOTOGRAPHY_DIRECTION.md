# VAS Photography Direction

## Purpose

VAS Photography Profiles define a repeatable agency look without weakening character identity. A profile is a versioned production contract that combines:

- camera, lens, and exposure intent for prompt compilation;
- a restrained post-decode ComfyUI finish;
- raw and finished asset lineage;
- archival EXIF and XMP metadata;
- clear disclosure that the camera profile is simulated.

The first house profile is `VAS Canon 5D Editorial v1`.

## Canon 5D Editorial v1

The profile targets fashionable, bold, potent, creative, international, professional agency photography. Its simulated capture specification is:

```text
Canon EOS 5D Mark IV
Canon EF 85mm f/1.4L IS USM
85 mm at f/2.8
1/500 second
ISO 100
```

The prompt compiler adds this capture intent alongside identity, scene, emotion, wardrobe, place, camera direction, and continuity. It also adds no-drift constraints against plastic skin, excessive smoothing, sharpening halos, synthetic bokeh, excessive HDR, CGI, and illustration.

## Generation and finishing path

The profile augments the existing production path:

```text
Approved scene
→ Prompt Recipe with Photography Profile lineage
→ Existing FLUX.2 character LoRA workflow
→ VAE decode
→ Raw SaveImage output
→ Exposure adjustment
→ Contrast adjustment
→ Color temperature adjustment
→ Restrained film grain
→ Restrained sharpening
→ Finished SaveImage output
→ VAS archival JPEG writer
```

VAS preserves the raw decoded output as an archived source asset. The finished output becomes the review candidate. Both assets retain the same Run, prompt recipe, identity pack, LoRA, workflow, scene, seed, and Photography Profile lineage. The finished asset points back to its raw parent.

Photography Profile finish values are injected into the workflow at generation time. Editing contrast, temperature, grain, or sharpening in Studio Ops therefore changes production behavior without creating a second generation path.

## EXIF camera simulation

The finished archival JPEG contains simulated catalog fields:

- camera make and model;
- lens model;
- focal length;
- aperture;
- shutter speed;
- ISO;
- narrative capture time as `DateTimeOriginal`;
- generation time as `DateTimeDigitized`;
- artist, software, description, and rights fields.

The metadata must never imply that a physical Canon camera made the image. VAS writes all of the following:

- `ImageDescription`: identifies the image as AI-generated and the camera fields as a simulated capture profile;
- `UserComment`: identifies the named VAS camera simulation and profile version;
- XMP `vas:CameraSimulation="true"`;
- Photography Profile ID and version;
- asset, character, and prompt recipe IDs.

This gives archival systems useful camera-style fields while preserving accurate provenance.

## Product controls

Studio Ops includes a Photography tab for the active house profile, capture specification, finish values, workflow link, prompt direction, negative constraints, and simulation disclosure.

Each Life scene exposes the active Photography Profile before `Create Booking`. The selected profile is stored on the scene, content brief, prompt recipe, generation manifest, raw asset, and finished asset.

The Asset Library identifies raw captures and branded finishes and displays the archival camera-simulation disclosure.

## Extension boundary

Future 35 mm film, medium-format digital, medium-format film, and named film-stock emulations should be added as new profile versions. Existing assets must retain the exact profile version used to create them. A profile change must not rewrite prior prompt recipes, manifests, image files, or EXIF.
