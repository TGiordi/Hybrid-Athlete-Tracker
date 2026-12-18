# Supabase de HAT

- `migrations/`: cambios aplicados a la base, en orden. Ya están corridos en el proyecto HAT-Backend.
- `functions/coach/`: función del coach con IA. Descuenta créditos con `consume_ai_credit` (solo la puede llamar el servidor) y los devuelve si Gemini falla.
- `templates/`: mails de registro, ingreso, invitación, cambio de mail, cambio de contraseña y código, con la estética de HAT. `build.py` los genera; se copian en Supabase › Authentication › Emails › Templates (el asunto de cada uno está en `subjects.json`).
