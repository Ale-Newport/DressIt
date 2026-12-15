# App Store: ficha, privacidad y revisión

Borrador del 9 de diciembre de 2026, hecho a partir de lo que el código recoge de verdad. Lo marcado
**[tú]** solo lo puedes decidir o rellenar tú: no se ha inventado ningún dato de empresa, correo ni precio.

## 1. Ficha

| Campo | Propuesta |
| --- | --- |
| Nombre (30) | DressIt |
| Subtítulo (30) | Tu armario, con estilo propio |
| Categoría | Estilo de vida (secundaria: Compras) |
| Idioma principal | Español (España) |
| Palabras clave (100) | armario,ropa,outfits,estilo,moda,looks,prendas,vestidor,maleta,tiempo,calendario,probador |
| URL de soporte | **[tú]** `https://<dominio>/support`, la página que hace la web (`apps/web`) |
| URL de privacidad | **[tú]** `https://<dominio>/privacy` |
| Copyright | **[tú]** tu nombre o el de tu empresa |

**Texto promocional (170)**: Fotografía tu ropa y DressIt la ordena, te propone qué ponerte según el tiempo
y tu agenda, y prepara tus maletas.

**Descripción**:

> DressIt convierte las fotos de tu ropa en un armario ordenado. Haz una foto, aunque salgan varias
> prendas, y DressIt las separa, las nombra y les pone una foto de estudio limpia.
>
> Cada día te propone qué ponerte con lo que ya tienes, según el tiempo de tu ciudad y lo que tienes en
> el calendario. Guarda tus outfits, mira qué te pusiste y cuándo, y descubre qué prendas no usas.
>
> Con DressIt Premium además puedes probarte los outfits en tu avatar, planificar la semana entera,
> preparar la maleta de un viaje y hablar con tu estilista.
>
> Tus fotos son tuyas: no se usan para entrenar modelos ni se venden. Puedes exportar o borrar todos tus
> datos desde la app.

No pongas precios en el texto: la App Store los muestra según el país. No menciones funciones que no estén
en la build que se revisa (la foto de máxima calidad no está en la nube).

**Capturas**: solo de la app real, de una build de TestFlight y con una cuenta de demostración sin datos
personales. Tamaños: iPhone de 6,9" (1320 × 2868) obligatorio; Apple escala el resto.

## 2. Privacidad (App Privacy en App Store Connect)

Sin seguimiento: no hay publicidad, no se cruzan datos con otras empresas y no hace falta App Tracking
Transparency.

| Tipo de dato | Qué es en DressIt | ¿Vinculado al usuario? | Finalidad |
| --- | --- | --- | --- |
| Correo electrónico | Cuenta (API de DressIt) | Sí | Funcionalidad de la app |
| Nombre | Nombre visible | Sí | Funcionalidad de la app |
| Fotos o vídeos | Fotos de prendas y, con consentimiento, fotos propias para el avatar | Sí | Funcionalidad de la app |
| Otro contenido del usuario | Outfits, notas, viajes, mensajes al estilista, eventos del calendario (título, hora y lugar, con consentimiento) | Sí | Funcionalidad de la app |
| Ubicación aproximada | Ciudad, o ubicación reducida a ~1 km, para el tiempo | Sí | Funcionalidad de la app |
| ID de usuario | Id de la cuenta | Sí | Funcionalidad, analítica (con consentimiento) |
| Interacción con el producto | Eventos de PostHog, solo si el usuario acepta la analítica | Sí | Analítica |
| Historial de compras | Estado de la suscripción (RevenueCat) | Sí | Funcionalidad de la app |
| Datos de fallos y de rendimiento | Sentry, sin capturas de pantalla ni contenido | Sí (id de cuenta) | Funcionalidad de la app |

Proveedores que reciben datos (los tiene que nombrar la política de privacidad y necesitan un acuerdo de
tratamiento de datos, DPA): Cloudflare (alojamiento, IA, imágenes), Neon (base de datos, UE),
RevenueCat (suscripciones), PostHog (UE, analítica con consentimiento), Sentry (errores), Apple (Sign in
with Apple, compras). Open-Meteo recibe solo coordenadas aproximadas, sin datos de la cuenta.

Los SDK de terceros (RevenueCat, PostHog y Sentry) traen su propio `PrivacyInfo.xcprivacy`.
Antes de enviar la build, comprueba en Xcode (Product → Archive → Generate Privacy Report) que el informe
coincide con esta tabla.

## 3. Revisión

- **Cuenta de demostración [tú]**: crea una cuenta de prueba, en el backend al que apunte la build, con algunas prendas y outfits.
  Pon su correo y contraseña en «App Review Information», no en el repositorio.
- **Sign in with Apple**: ya está, porque la app ofrece inicio de sesión con correo (guideline 4.8).
- **Borrar la cuenta** (5.1.1(v)): Perfil → Privacidad y datos → Borrar cuenta → Borrar definitivamente.
  Borra los datos, las imágenes y la cuenta de acceso, revoca la autorización de Sign in with Apple y avisa
  de que la suscripción se cancela en los ajustes del Apple ID. Pasos para el usuario: `/delete-account/`.
- **Compras** (3.1.1, 3.1.2): todo lo de pago se vende con compras dentro de la app a través de
  RevenueCat. El paywall de RevenueCat muestra el precio, la duración, la renovación automática y enlaces a
  los términos y a la privacidad (configúralos en su panel). «Restaurar compras» está en Perfil → DressIt Premium.
- **IA generativa**: la app genera fotos de estudio y pruebas en un avatar a partir de las fotos del propio
  usuario. En las notas de revisión, di que las imágenes generadas se marcan como hechas con IA en la app
  y que las fotos propias para el avatar requieren consentimiento expreso.
- **Notas para el revisor (borrador)**: «Inicia sesión con la cuenta de demostración. Para probar la
  importación, usa una foto de ropa. Las compras funcionan en sandbox. Las funciones Premium muestran el
  paywall a una cuenta gratuita.»
- **Cifrado**: `usesNonExemptEncryption: false` (solo HTTPS del sistema), ya en `app.config.ts`.
- **Clasificación por edad**: el cuestionario de Apple sale 4+ (no hay contenido de usuarios publicado ni
  chat entre usuarios). La edad mínima de la cuenta la fijan los términos **[tú]**: en España un menor
  puede consentir el tratamiento de sus datos desde los 14 años (LOPDGDD, art. 7).

## 4. Antes de enviar

- [ ] Productos de suscripción creados y «Ready to Submit» en App Store Connect **[tú]**
- [ ] Offering por defecto en RevenueCat con esos productos y su paywall **[tú]**
- [ ] Backend en la nube desplegado y la build apuntando a él ([cloud.md](cloud.md))
- [ ] URLs de soporte y privacidad publicadas (`apps/web`)
- [ ] Cuenta de demostración **[tú]**
- [ ] Capturas de la build real
- [ ] Informe de privacidad de Xcode revisado frente a §2
