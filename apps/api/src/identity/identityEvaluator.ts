import { readFileSync } from "node:fs";

export interface IdentityEvaluationResult {
  available: boolean;
  faceCount: number | null;
  similarity: number | null;
  model: string | null;
  models?: unknown;
  error?: string;
}

export async function evaluateIdentity(
  evaluatorUrl: string,
  referencePath: string,
  candidatePath: string
): Promise<IdentityEvaluationResult> {
  try {
    const response = await fetch(new URL("/compare", evaluatorUrl), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        referenceBase64: readFileSync(referencePath).toString("base64"),
        candidateBase64: readFileSync(candidatePath).toString("base64")
      }),
      signal: AbortSignal.timeout(30_000)
    });
    const payload = await response.json() as Record<string, unknown>;
    if (!response.ok) {
      return { available: true, faceCount: null, similarity: null, model: null, error: String(payload.error ?? `Evaluator returned ${response.status}`) };
    }
    const faceCount = Number(payload.faceCount);
    const similarity = Number(payload.similarity);
    if (typeof payload.faceCount !== "number" || typeof payload.similarity !== "number" || !Number.isInteger(faceCount) || faceCount < 0 || !Number.isFinite(similarity) || similarity < -1 || similarity > 1) {
      return { available: true, faceCount: null, similarity: null, model: String(payload.model ?? "unknown"), error: "Evaluator returned invalid scores" };
    }
    return { available: true, faceCount, similarity, model: String(payload.model ?? "opencv-yunet-sface"), models: payload.models };
  } catch (error) {
    return {
      available: false,
      faceCount: null,
      similarity: null,
      model: null,
      error: error instanceof Error ? error.message : "Identity evaluator unavailable"
    };
  }
}

export async function detectPalms(url:string,candidate:string){
  try {
    const response=await fetch(new URL("/palms",url),{
      method:"POST",headers:{"content-type":"application/json"},
      body:JSON.stringify({candidateBase64:readFileSync(candidate).toString("base64")}),
      signal:AbortSignal.timeout(12000)
    });
    if(!response.ok)return;
    const data=await response.json() as {palms?:unknown};
    return Array.isArray(data.palms)?data.palms.slice(0,6):undefined;
  } catch {return undefined;}
}
