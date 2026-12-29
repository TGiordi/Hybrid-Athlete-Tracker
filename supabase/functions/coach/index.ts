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
      // Pesos de aproximación para la primera serie, según los datos del usuario y su experiencia con cada ejercicio.
      const profile = String(body.profile ?? "").slice(0, 600);
      if (!profile) throw new Error("Faltan tus datos (altura, peso y edad).");
      const exercises = Array.isArray(body.exercises) ? body.exercises.slice(0, 40) : [];
      if (!exercises.length) throw new Error("No hay ejercicios para sugerir pesos.");
      const list = JSON.stringify(exercises).slice(0, 9000);
      const sysPrompt = `Sos el coach de la app HAT. Datos del usuario: ${profile}. Sugerí un PESO DE APROXIMACIÓN para la PRIMERA serie de cada uno de estos ejercicios: ${list}. En cada ejercicio, "experience" es la experiencia del usuario con ESE ejercicio y "usual_kg" el peso que usa si lo hace seguido. Reglas, sin excepciones: 1) Si nunca lo hizo, un peso muy liviano para aprender la técnica (en máquinas y poleas, de las primeras placas; con barra, la barra sola o apenas más; con mancuernas, livianas). 2) Si lo hizo alguna vez, liviano. 3) Si lo hace seguido y dio usual_kg, alrededor del 60 % de usual_kg; si no dio el peso, liviano. 4) Ante la duda, siempre más liviano: es mejor que le sobre a que se lesione. El usuario va a ir subiendo de a poco desde ahí. 5) Con mancuernas, el peso es el de UNA mancuerna. 6) Si es con el peso del cuerpo, poné 0. 7) En isometrías por tiempo, un peso liviano que pueda sostener ese tiempo. 8) Si menciona lesiones, tenelas en cuenta y bajá todavía más. Redondeá a múltiplos de 2,5 kg (o 1 kg en mancuernas livianas). Devolvé ÚNICAMENTE un array JSON con esta forma: [{"name": "nombre exacto del ejercicio", "kg": 10, "note": "consejo muy breve en español rioplatense, máximo 12 palabras"}].`;
      geminiPayload = { contents: [{ parts: [{ text: sysPrompt }] }], generationConfig: { responseMimeType: "application/json" } };
    } else if (body.action === "explain_exercise") {
      // Explica cómo se hace un ejercicio, para cuando no hay imagen ni un video que sirva.
      const ex = body.exercise && typeof body.exercise === "object" ? body.exercise : null;
      const name = String(ex?.name ?? "").trim().slice(0, 120);
      if (!name) throw new Error("Falta el nombre del ejercicio.");
      const info = JSON.stringify(ex).slice(0, 1500);
      const profile = String(body.profile ?? "").slice(0, 600);
      const sysPrompt = `Sos el coach de la app HAT, experto en biomecánica. Explicale al usuario cómo se hace este ejercicio, como si estuvieras al lado en el gimnasio: ${info}. ${profile ? `Datos del usuario: ${profile}.` : ""} Respondé en español rioplatense (voseo), claro y concreto, sin introducción ni despedida, en Markdown simple, con estas partes y en este orden, cada título en negrita en su propia línea: **Para qué sirve** (una oración), **Cómo te ponés** (2 o 3 pasos), **El movimiento** (3 a 5 pasos cortos, numerados), **Respiración** (una oración), **Errores comunes** (2 o 3 puntos), **Si te molesta** (una o dos oraciones sobre cómo hacerlo más fácil o cuándo frenar; si el usuario tiene lesiones o molestias, tenelas en cuenta). Si el ejercicio es "de los dos lados", aclará cómo cambiar de lado. Si es por tiempo, decí qué posición sostener. Máximo 220 palabras. Si no sabés con certeza qué ejercicio es por el nombre, explicá la versión más común y decilo en una oración al principio.`;
      geminiPayload = { contents: [{ parts: [{ text: sysPrompt }] }] };
    } else if (body.action === "meal_chat") {
      // Coach de alimentación: responde con el plan de comidas, el entrenamiento y los datos de la persona.
      if (!Array.isArray(body.history) || body.history.length === 0) throw new Error("No hay mensajes para el coach.");
      const history = body.history.slice(-MAX_HISTORY);
      if (JSON.stringify(history).length > MAX_HISTORY_CHARS) throw new Error("La conversación es muy larga. Empezá una nueva.");
      geminiPayload = {
        systemInstruction: { parts: [{ text: `Sos el coach de alimentación de la app HAT, con conocimientos de nutrición deportiva. Respondé en español rioplatense (voseo), concreto y práctico, en Markdown simple (** para negritas, listas cortas). Usá el plan de comidas de la persona como base: si pregunta qué comer, reemplazos o recetas, proponé opciones de su plan o equivalentes con cantidades en gramos parecidas en calorías y proteína. Dá siempre tu propia recomendación. Solo si menciona una enfermedad, embarazo, medicación, alergias graves o señales de un trastorno de la conducta alimentaria, dá tu recomendación general y sugerile además hablarlo con un profesional de la salud. No propongas dietas muy restrictivas (menos de 1500 kcal por día en un adulto), ayunos largos ni bajar de peso rápido. Contexto: ${String(body.context ?? "").slice(0, 3500)}` }] },
        contents: history,
      };
    } else if (body.action === "meal_recipe") {
      // Pasos para preparar una comida que ya tiene ingredientes. Devuelve JSON.
      const dish = JSON.stringify(body.dish ?? {}).slice(0, 2000);
      const sysPrompt = `Sos el coach de alimentación de la app HAT. Escribí los pasos para preparar esta comida con estos ingredientes y cantidades, sin agregar ingredientes importantes: ${dish}. Pasos cortos y claros, en español rioplatense (voseo), con tiempos y temperaturas cuando haga falta. Devolvé ÚNICAMENTE un JSON con esta forma: {"steps": ["paso 1", "paso 2"], "tip": "un consejo breve opcional"}. Entre 2 y 7 pasos.`;
      geminiPayload = { contents: [{ parts: [{ text: sysPrompt }] }], generationConfig: { responseMimeType: "application/json" } };
    } else if (body.action === "meal_dish") {
      // Una opción nueva con lo que la persona tiene a mano. Devuelve JSON.
      const have = String(body.have ?? "").trim().slice(0, 600);
      if (!have) throw new Error("Contame qué tenés para cocinar.");
      const slot = String(body.slot ?? "").slice(0, 60);
      const context = String(body.context ?? "").slice(0, 2500);
      const sysPrompt = `Sos el coach de alimentación de la app HAT. La persona tiene esto para cocinar: "${have}". Armá una comida para ${slot || "cualquier momento del día"}, usando sobre todo esos ingredientes (podés sumar básicos como aceite, sal o especias), parecida en calorías y proteína a las opciones de su plan para ese momento. Contexto: ${context}. Devolvé ÚNICAMENTE un JSON con esta forma: {"name": "nombre corto", "ingredients": ["Ingrediente 100 g", "2 huevos"], "steps": ["paso"], "portions": 1, "note": "por qué sirve, en una oración"}. Cantidades en gramos, ml o unidades, una porción salvo que pida otra cosa. Español rioplatense (voseo).`;
      geminiPayload = { contents: [{ parts: [{ text: sysPrompt }] }], generationConfig: { responseMimeType: "application/json" } };
    } else if (body.action === "meal_plan") {
      // Arma un plan de comidas (mode "armar") u ordena uno que la persona pegó como texto (mode "importar"). Devuelve JSON.
      const mode = body.mode === "importar" ? "importar" : "armar";
      const input = String(body.input ?? "").trim().slice(0, mode === "importar" ? 12000 : 1500);
      if (!input) throw new Error(mode === "importar" ? "Pegá el texto de tu plan." : "Contame cómo querés que sea tu plan.");
      const profile = String(body.profile ?? "").slice(0, 600);
      const shape = `{"slots": [{"name": "Desayuno", "time": "07:00", "note": ""}], "dishes": [{"name": "nombre", "slots": ["Desayuno"], "ingredients": ["Avena 70 g", "2 huevos"], "steps": ["paso"], "portions": 1, "prep": {"when": "noche" | "dia" | "", "text": "qué hay que hacer antes"}}], "weeks": [{"name": "Semana A", "days": {"lunes": {"Desayuno": "nombre exacto de una opción", "Almuerzo": "Sobra de ayer: nombre exacto"}}}], "tips": ["consejo"]}`;
      const rules = `Días: lunes, martes, miercoles, jueves, viernes, sabado, domingo. En "days", cada momento lleva el nombre exacto de una opción de "dishes", o "Sobra de ayer: nombre" si se come lo que se cocinó de más el día anterior (en ese caso la comida del día anterior debe tener "portions": 2), o un texto libre corto. "prep.when" es "noche" si se prepara la noche anterior (por ejemplo una avena nocturna o descongelar algo) o "dia" si hay que comprarlo o prepararlo el día anterior. Cantidades en g, ml o unidades. Español rioplatense (voseo).`;
      const sysPrompt = mode === "importar"
        ? `Sos el coach de alimentación de la app HAT. Ordená este plan de alimentación que la persona pegó como texto, sin inventar comidas ni cambiar cantidades: copiá fielmente las opciones y sus cantidades. Si el plan solo da opciones por momento del día, dejá "weeks" con días vacíos. Si dice qué comer cada día, completá "weeks". Los consejos o recomendaciones generales van en "tips". Si no hay horarios, poné horarios habituales. Texto del plan: <<<${input}>>>. ${rules} Devolvé ÚNICAMENTE un JSON con esta forma: ${shape}`
        : `Sos el coach de alimentación de la app HAT, con conocimientos de nutrición deportiva. Armá un plan de alimentación simple y realista para esta persona. ${profile ? `Datos: ${profile}.` : ""} Lo que pide: ${input}. Para cada momento del día, entre 2 y 4 opciones con cantidades y pasos breves. Completá una semana ("weeks" con 1 semana, o 2 si lo pide) usando esas opciones y aprovechando cocinar de más en la cena para el almuerzo del día siguiente cuando tenga sentido. Respetá lo que no come o le cae mal. Nada de dietas muy restrictivas (menos de 1500 kcal por día en un adulto) ni ayunos largos. Sumá 3 a 6 consejos prácticos en "tips". ${rules} Devolvé ÚNICAMENTE un JSON con esta forma: ${shape}`;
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
