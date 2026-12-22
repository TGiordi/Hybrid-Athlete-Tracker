import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const MODEL = "gemini-3.1-flash-lite-preview";
const MAX_PROMPT = 2000;        // caracteres del pedido de rutina
const MAX_HISTORY = 30;         // mensajes del chat que se mandan
const MAX_HISTORY_CHARS = 20000;

// Las respuestas siguen saliendo con estado 200 y { error } porque así las lee la versión actual de la app.
const reply = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 200 });

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return reply({ error: "Método no permitido." });

  let admin: ReturnType<typeof createClient> | null = null;
  let charged = false;
  let userId = "";

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) throw new Error("Acceso denegado.");

    const url = Deno.env.get("SUPABASE_URL") ?? "";
    const userClient = createClient(url, Deno.env.get("SUPABASE_ANON_KEY") ?? "", {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: { user }, error: authError } = await userClient.auth.getUser();
    if (authError || !user) throw new Error("Sesión inválida.");
    userId = user.id;

    // Validar el pedido antes de gastar un crédito.
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") throw new Error("Pedido inválido.");

    let geminiPayload: Record<string, unknown>;
    if (body.action === "generate_routine") {
      const prompt = String(body.prompt ?? "").trim().slice(0, MAX_PROMPT);
      if (!prompt) throw new Error("Contame qué rutina querés armar.");
      const sysPrompt = `Actúa como entrenador de élite y arma una rutina semanal para: "${prompt}". Devuelve ÚNICAMENTE un array JSON válido. Estructura: [{"day_of_week": "lunes", "exercise_name": "Nombre", "sets": 4, "target_reps": "8-12", "has_video": false, "youtube_url": "", "has_image": false, "image_url": ""}]. Todo video o imagen en false o vacío.`;
      geminiPayload = { contents: [{ parts: [{ text: sysPrompt }] }] };
    } else if (body.action === "chat") {
      if (!Array.isArray(body.history) || body.history.length === 0) throw new Error("No hay mensajes para el coach.");
      const history = body.history.slice(-MAX_HISTORY);
      if (JSON.stringify(history).length > MAX_HISTORY_CHARS) throw new Error("La conversación es muy larga. Empezá una nueva.");
      geminiPayload = {
        systemInstruction: { parts: [{ text: `Eres el 'Coach Inteligente' de la app HAT. Eres un experto en biomecánica y entrenamiento. Respondé en español rioplatense (voseo), de forma amigable y concreta, con formato Markdown simple (** para negritas y saltos de línea entre párrafos). ${String(body.context ?? "").slice(0, 1500)}` }] },
        contents: history,
      };
    } else if (body.action === "adjust") {
      // Propone cambios concretos sobre la rutina del día. Devuelve JSON.
      const request = String(body.request ?? "").trim().slice(0, MAX_PROMPT);
      if (!request) throw new Error("Contame qué querés cambiar.");
      const routine = JSON.stringify(body.routine ?? []).slice(0, 8000);
      const context = String(body.context ?? "").slice(0, 1000);
      const sysPrompt = `Sos el coach de la app HAT. Respondé en español rioplatense (voseo). El usuario tiene esta rutina para el día: ${routine}. Contexto: ${context}. Pedido del usuario: "${request}". Proponé solo los cambios necesarios. Devolvé ÚNICAMENTE un JSON con esta forma: {"summary": "explicación breve", "changes": [{"op": "replace" | "add" | "remove" | "modify", "target": "nombre exacto del ejercicio de la rutina (vacío si op es add)", "exercise": {"name": "Nombre", "sets": 3, "type": "carga" | "tiempo", "scheme": "10-12 reps", "targetSec": 45, "restSec": 90}, "reason": "por qué"}]}. Para remove no hace falta exercise. Máximo 6 cambios.`;
      geminiPayload = { contents: [{ parts: [{ text: sysPrompt }] }], generationConfig: { responseMimeType: "application/json" } };
    } else if (body.action === "starting_weights") {
      // Pesos para arrancar ejercicios sin historial, a partir de los datos del usuario y lo que ya levanta.
      const profile = String(body.profile ?? "").slice(0, 600);
      if (!profile) throw new Error("Faltan tus datos (altura, peso, edad y experiencia).");
      const exercises = Array.isArray(body.exercises) ? body.exercises.slice(0, 40) : [];
      if (!exercises.length) throw new Error("No hay ejercicios para sugerir pesos.");
      const list = JSON.stringify(exercises).slice(0, 8000);
      const refs = (Array.isArray(body.reference) ? body.reference.slice(0, 30) : []).map((r: unknown) => String(r).slice(0, 120)).join("; ");
      const sysPrompt = `Sos el coach de la app HAT. Datos del usuario: ${profile}. ${refs ? `Lo que ya levanta en otros ejercicios: ${refs}.` : "Todavía no tiene pesos anotados en otros ejercicios."} Sugerí el peso para la PRIMERA serie de cada uno de estos ejercicios, que nunca hizo: ${list}. Sé conservador: que pueda hacer todas las repeticiones con buena técnica y le sobren 2 o 3. Si el ejercicio es con mancuernas, el peso es el de UNA mancuerna. Si es con el peso del cuerpo, poné 0. En isometrías por tiempo, el peso que pueda sostener ese tiempo. Si menciona lesiones, tenelas en cuenta. Redondeá a múltiplos de 2,5 kg (o 1 kg en mancuernas livianas). Devolvé ÚNICAMENTE un array JSON con esta forma: [{"name": "nombre exacto del ejercicio", "kg": 20, "note": "consejo muy breve en español rioplatense, máximo 12 palabras"}].`;
      geminiPayload = { contents: [{ parts: [{ text: sysPrompt }] }], generationConfig: { responseMimeType: "application/json" } };
    } else {
      throw new Error("Acción desconocida.");
    }

    const apiKey = (Deno.env.get("GEMINI_API_KEY") ?? "").trim();
    if (!apiKey) throw new Error("Falta configurar GEMINI_API_KEY en la bóveda.");

    // Descontar el crédito de forma atómica con permisos del servidor.
    admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "");
    const { data: credit, error: creditError } = await admin.rpc("consume_ai_credit", { p_user: userId }).single();
    if (creditError) throw new Error("No se pudieron revisar tus créditos.");
    if (!credit.ok) throw new Error("Límite alcanzado. Esperá una hora para recibir más créditos.");
    charged = !credit.infinite;

    const googleResponse = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent?key=${apiKey}`,
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(geminiPayload) },
    );
    const data = await googleResponse.json();
    if (!googleResponse.ok) throw new Error(data.error?.message || "Rechazo de Google.");

    return reply({ response: data, remaining_credits: credit.infinite ? "∞" : credit.remaining });
  } catch (error) {
    // Si el crédito ya se había descontado y la IA falló, se devuelve.
    if (charged && admin && userId) await admin.rpc("refund_ai_credit", { p_user: userId });
    const msg = error instanceof Error ? error.message : String(error);
    return reply({ error: msg });
  }
});
