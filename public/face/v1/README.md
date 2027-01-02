# Face model for attendance

Files of [`@vladmandic/face-api`](https://www.npmjs.com/package/@vladmandic/face-api) **1.7.15** (MIT, see `LICENSE.txt`),
copied unchanged from the npm package: `dist/face-api.esm.js` (here `face-api.js`) and three models from `model/`.

- `tiny_face_detector`: finds the face
- `face_landmark_68`: 68 points, used to see a turned head and an open mouth
- `face_recognition`: turns a face into 128 numbers (from dlib's public-domain model)

They are served from our own site so no picture and no request goes to another company, and only the
camera page loads them. The project is archived, so the version will not change. To swap the model, add a new
folder (`v2`) and change `FACE_MODEL` and `FACE_MODEL_PATH` in `src/lib/face-match.ts`: everyone then registers again.
