# Supabase de HAT

- `migrations/`: cambios aplicados a la base, en orden. Ya están corridos en el proyecto HAT-Backend.
- `functions/coach/`: función del coach con IA. Descuenta créditos con `consume_ai_credit` (solo la puede llamar el servidor) y los devuelve si Gemini falla.
