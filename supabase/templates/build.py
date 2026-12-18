"""Genera los mails de Supabase Auth con la estética de HAT.
Uso: python3 build.py  -> escribe un .html por plantilla y subjects.json."""
import json, pathlib

OUT = pathlib.Path(__file__).parent
LOGO = "https://tgiordi.github.io/Hybrid-Athlete-Tracker/v3/icons/icon-192.png"
FONT = "'Montserrat', 'Helvetica Neue', Arial, sans-serif"
C = dict(bg="#F3EEE3", card="#FBF8F1", ink="#1A2333", muted="#5F5A50", line="#DCD2BF",
         soft="#E7DFCD", primary="#1F3A5F", on="#FBF8F1")

def page(title, intro, cta=None, url="{{ .ConfirmationURL }}", extra="", note=""):
    button = ""
    fallback = ""
    if cta:
        button = f'''
          <tr><td style="padding:8px 32px 8px 32px;">
            <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
              <td bgcolor="{C['primary']}" style="border-radius:12px;">
                <a href="{url}" style="display:inline-block;padding:14px 28px;font-family:{FONT};font-size:15px;font-weight:700;color:{C['on']};text-decoration:none;border-radius:12px;">{cta}</a>
              </td></tr></table>
          </td></tr>'''
        fallback = f'''
          <tr><td style="padding:20px 32px 0 32px;font-family:{FONT};font-size:12px;line-height:18px;color:{C['muted']};">
            Si el botón no abre, copiá este link en el navegador.<br>
            <a href="{url}" style="color:{C['primary']};word-break:break-all;">{url}</a>
          </td></tr>'''
    return f'''<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light"><title>{title}</title></head>
<body style="margin:0;padding:0;background:{C['bg']};">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="{C['bg']}" style="background:{C['bg']};">
  <tr><td align="center" style="padding:32px 16px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:480px;">
      <tr><td style="padding:0 4px 16px 4px;">
        <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
          <td><img src="{LOGO}" width="36" height="36" alt="" style="display:block;border:0;border-radius:9px;"></td>
          <td style="padding-left:10px;font-family:{FONT};font-size:18px;font-weight:800;color:{C['ink']};">HAT</td>
        </tr></table>
      </td></tr>
      <tr><td bgcolor="{C['card']}" style="background:{C['card']};border:1px solid {C['line']};border-radius:18px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
          <tr><td style="padding:32px 32px 8px 32px;font-family:{FONT};font-size:24px;line-height:30px;font-weight:800;color:{C['ink']};">{title}</td></tr>
          <tr><td style="padding:0 32px 20px 32px;font-family:{FONT};font-size:15px;line-height:23px;color:{C['ink']};">{intro}</td></tr>{extra}{button}{fallback}
          <tr><td style="padding:24px 32px 32px 32px;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
              <td style="border-top:1px solid {C['line']};padding-top:16px;font-family:{FONT};font-size:12px;line-height:18px;color:{C['muted']};">{note}</td>
            </tr></table>
          </td></tr>
        </table>
      </td></tr>
      <tr><td align="center" style="padding:20px 8px 0 8px;font-family:{FONT};font-size:11px;line-height:16px;color:{C['muted']};">
        HAT · Hybrid Athlete Tracker<br>Este mail se envía automáticamente. Las respuestas no se leen.
      </td></tr>
    </table>
  </td></tr>
</table>
</body></html>
'''

code_block = f'''
          <tr><td style="padding:4px 32px 8px 32px;">
            <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
              <td bgcolor="{C['soft']}" style="border-radius:12px;padding:14px 24px;font-family:{FONT};font-size:28px;font-weight:800;letter-spacing:6px;color:{C['primary']};">{{{{ .Token }}}}</td>
            </tr></table>
          </td></tr>'''

T = {
  "confirmation": ("Confirmá tu cuenta de HAT", page(
      "Confirmá tu mail",
      "Te registraste en HAT con <strong>{{ .Email }}</strong>. Tocá el botón para activar la cuenta y empezar a registrar tus entrenamientos.",
      "Confirmar mi cuenta",
      note="Si no te registraste en HAT, ignorá este mail. La cuenta no se activa.")),
  "invite": ("Te invitaron a HAT", page(
      "Te invitaron a HAT",
      "HAT es una app para registrar tus rutinas de gimnasio, tus recorridos en bici o corriendo y tu progreso. Aceptá la invitación para crear tu cuenta.",
      "Aceptar invitación",
      note="Si no esperabas esta invitación, ignorá este mail.")),
  "magic_link": ("Tu link para entrar a HAT", page(
      "Entrá a HAT",
      "Pediste entrar a tu cuenta sin contraseña. Tocá el botón y vas directo a la app.",
      "Entrar a HAT",
      note="El link sirve una sola vez y vence en una hora. Si no lo pediste, ignorá este mail. Tu cuenta sigue igual.")),
  "email_change": ("Confirmá tu nuevo mail en HAT", page(
      "Confirmá tu nuevo mail",
      "Pediste cambiar el mail de tu cuenta de <strong>{{ .Email }}</strong> a <strong>{{ .NewEmail }}</strong>. Tocá el botón para confirmar el cambio.",
      "Confirmar el cambio",
      note="Si no pediste este cambio, ignorá este mail y tu cuenta sigue con el mail de siempre.")),
  "recovery": ("Cambiá tu contraseña de HAT", page(
      "Elegí una contraseña nueva",
      "Pediste cambiar la contraseña de tu cuenta <strong>{{ .Email }}</strong>. Tocá el botón y elegí una nueva.",
      "Cambiar contraseña",
      note="El link vence en una hora. Si no lo pediste, ignorá este mail. Tu contraseña no cambia.")),
  "reauthentication": ("Tu código de verificación de HAT", page(
      "Tu código de verificación",
      "Ingresá este código en la app para confirmar que sos vos.",
      extra=code_block,
      note="Si no pediste este código, ignorá este mail.")),
}

subjects = {}
for key, (subject, html) in T.items():
    (OUT / f"{key}.html").write_text(html, encoding="utf-8")
    subjects[key] = subject
(OUT / "subjects.json").write_text(json.dumps(subjects, ensure_ascii=False, indent=2), encoding="utf-8")
print("ok", list(subjects))
