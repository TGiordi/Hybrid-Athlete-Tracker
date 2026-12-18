// Configuración de HAT v3.
// La clave "anon" de Supabase es pública por diseño: lo que protege los datos
// son las políticas de seguridad (RLS) de cada tabla en Supabase.
export const SUPABASE_URL = 'https://kqmkseiwgdzwzmtqdcxk.supabase.co';
export const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImtxbWtzZWl3Z2R6d3ptdHFkY3hrIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzMyMzQ0NTMsImV4cCI6MjA4ODgxMDQ1M30.b3kQ8JSYaMCrRdgxoyek6xXF4Hhv_9H8edEN4c7oF8U';

// Dirección pública de esta versión (para los mails de alta y de cambio de contraseña).
export const APP_URL = 'https://tgiordi.github.io/Hybrid-Athlete-Tracker/v3/';

// Versión anterior, para lo que todavía no está en v3.
export const LEGACY_URL = '../index.html';

export const supabase = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
