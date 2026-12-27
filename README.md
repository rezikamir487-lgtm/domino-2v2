# Domino 2v2 Online — Starter

A mobile-friendly Arabic private-room domino game for four players (two teams). Built with Node.js, Express and Socket.IO.

## Included
- Private room creation with a 6-character invite code
- Four seats; teams are seats 1+3 versus seats 2+4
- Real-time room state, turns, domino placement and in-room text chat
- Configurable double set (6/9/12), hand size, target score and draw rule fields
- Basic round scoring and next-round flow
- Responsive Arabic RTL interface

## Run locally
1. Install Node.js 18 or newer.
2. In this folder run `npm install`.
3. Run `npm start`.
4. Open `http://localhost:3000` in four browser tabs/devices.
5. Create a room on one device and join with its code from the other three.

For devices outside your local network, deploy the folder to a Node.js host that supports WebSockets (for example Render, Railway or Fly.io). Set the start command to `npm start` and expose the port provided in `PORT`.

## Important prototype notes
- This is a playable development starter, not yet a production release.
- Rooms and scores are stored in server memory; a server restart clears them. Production should use Redis or a database and persistent player identities.
- Use HTTPS/WSS in production, add rate limiting, room expiry, reconnection grace periods, moderation/reporting, and stronger server-side validation.
- Current client-side room settings are starter controls; the host rule values are accepted when creating a room. Extend the lobby update event to let the host edit them after creation.
- The UI's seat identity currently uses the chosen nickname. Production should use a server-issued seat token to handle duplicate nicknames and reconnections correctly.
- Rule details (opening tile, blocked-round scoring, draw/pass behavior, doubles orientation and target score) should be confirmed against the exact house rules before public launch.


## الدردشة الصوتية الخاصة (WebRTC)

- تمت إضافة اتصال صوتي مباشر بين أعضاء الغرفة الأربعة باستخدام WebRTC بنمط mesh.
- لا يُسمح بترحيل إشارات SDP/ICE إلا بين مقاعد الغرفة الخاصة نفسها.
- تشغيل الميكروفون وإيقافه يدوي عبر زر Toggle، مع زر مستقل لكتم الصوت الوارد.
- اطلب إذن الميكروفون من المتصفح؛ يجب تشغيل الموقع عبر HTTPS (أو localhost أثناء التطوير).
- يتضمن العميل خوادم STUN عامة للاختبار. للنشر الإنتاجي، أضف TURN موثوقاً (مثل coturn أو مزود TURN) إلى إعدادات `iceServers` لضمان الاتصال عبر شبكات NAT والجدران النارية المختلفة.
- الصوت متاح لجميع اللاعبين الأربعة في الغرفة الخاصة؛ لا يوجد بث عام أو اتصال خارج الغرفة.

### ملاحظات النشر

تثبيت وتشغيل: `npm install` ثم `npm start`. تأكد من نشر Socket.IO عبر HTTPS/WSS، وإضافة TURN credentials عبر متغيرات بيئة بدلاً من تضمين أسرار في كود المتصفح.


## Android / PWA preparation

- The `public/manifest.webmanifest`, service worker, and 192/512 PNG icons prepare the app for installation as a PWA and packaging with a Trusted Web Activity tool such as PWABuilder.
- Deploy the Node.js server over HTTPS first. The multiplayer server and WebRTC signaling still run on the hosted Node.js service; the service worker does not make online play work offline.
- After deployment, validate the HTTPS URL with PWABuilder and follow its Android package/signing steps. Keep the signing key private.
- This repository is not itself an APK; an Android package must be generated after the live HTTPS deployment.
