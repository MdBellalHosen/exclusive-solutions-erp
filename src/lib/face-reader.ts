/**
 * Finds and reads faces in the browser with the face-api model in public/face/v1 (see the README there).
 * The library is loaded from our own site the first time a camera page needs it, never in the bundle.
 */
import { FACE_MODEL_PATH, poseOf } from "./face-match.ts";

type Box = { x: number; y: number; width: number; height: number };
type Detected = { detection: { box: Box }; landmarks: { positions: { x: number; y: number }[] }; alignedRect: { box: Box } };
type Net = { loadFromUri(uri: string): Promise<void> };
type FaceApi = {
  nets: { tinyFaceDetector: Net; faceLandmark68Net: Net; faceRecognitionNet: Net };
  TinyFaceDetectorOptions: new (options: { inputSize: number; scoreThreshold: number }) => object;
  detectAllFaces(input: HTMLCanvasElement, options: object): { withFaceLandmarks(): Promise<Detected[]> };
  extractFaces(input: HTMLCanvasElement, regions: unknown[]): Promise<HTMLCanvasElement[]>;
  computeFaceDescriptor(face: HTMLCanvasElement): Promise<Float32Array>;
};

/** What is wrong with the picture, if anything. */
export type FaceProblem = "nobody" | "several" | "far" | "near" | "aside" | "dark";
export type FaceLook = { problem: FaceProblem } | { problem: null; turn: number; mouth: number; read: () => Promise<number[]> };

const LONG_SIDE = 480;

export class FaceReader {
  private readonly canvas = document.createElement("canvas");
  private readonly tiny = document.createElement("canvas");
  private readonly options: object;
  private readonly api: FaceApi;

  private constructor(api: FaceApi) {
    this.api = api;
    this.options = new api.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.45 });
    this.tiny.width = 32;
    this.tiny.height = 32;
  }

  private static loading: Promise<FaceReader> | null = null;

  /** Loads the library and the model once per visit. */
  static load(): Promise<FaceReader> {
    FaceReader.loading ??= FaceReader.create().catch((error: unknown) => {
      FaceReader.loading = null;
      throw error;
    });
    return FaceReader.loading;
  }

  private static async create(): Promise<FaceReader> {
    const url = `${FACE_MODEL_PATH}/face-api.js`;
    const api = (await import(/* webpackIgnore: true */ url)) as FaceApi;
    await Promise.all([api.nets.tinyFaceDetector, api.nets.faceLandmark68Net, api.nets.faceRecognitionNet].map((net) => net.loadFromUri(FACE_MODEL_PATH)));
    const reader = new FaceReader(api);
    // The first run is slow while the phone prepares the model; do it before the person is asked to move.
    const blank = document.createElement("canvas");
    blank.width = blank.height = 150;
    blank.getContext("2d")!.fillRect(0, 0, 150, 150);
    await api.detectAllFaces(blank, reader.options).withFaceLandmarks();
    await api.computeFaceDescriptor(blank);
    return reader;
  }

  async look(video: HTMLVideoElement): Promise<FaceLook> {
    const scale = Math.min(1, LONG_SIDE / Math.max(video.videoWidth, video.videoHeight));
    const width = Math.round(video.videoWidth * scale);
    const height = Math.round(video.videoHeight * scale);
    if (!width || !height) return { problem: "nobody" };
    const { canvas } = this;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    canvas.getContext("2d", { willReadFrequently: true })!.drawImage(video, 0, 0, width, height);

    const found = (await this.api.detectAllFaces(canvas, this.options).withFaceLandmarks()).sort((a, b) => b.detection.box.width - a.detection.box.width);
    const face = found[0];
    if (!face) return { problem: this.isDark() ? "dark" : "nobody" };
    const box = face.detection.box;
    if (found[1] && found[1].detection.box.width > box.width * 0.6) return { problem: "several" };
    const short = Math.min(width, height);
    if (box.width < short * 0.24) return { problem: "far" };
    if (box.width > short * 0.85) return { problem: "near" };
    const off = Math.hypot(box.x + box.width / 2 - width / 2, box.y + box.height / 2 - height / 2);
    if (off > short * 0.28) return { problem: "aside" };
    return {
      problem: null,
      ...poseOf(face.landmarks.positions),
      // Reads the picture this look was taken from, so call it before the next look.
      read: async () => {
        const [cut] = await this.api.extractFaces(canvas, [face.alignedRect]);
        return Array.from(await this.api.computeFaceDescriptor(cut));
      },
    };
  }

  private isDark(): boolean {
    const context = this.tiny.getContext("2d", { willReadFrequently: true })!;
    context.drawImage(this.canvas, 0, 0, 32, 32);
    const { data } = context.getImageData(0, 0, 32, 32);
    let light = 0;
    for (let i = 0; i < data.length; i += 4) light += data[i] * 0.3 + data[i + 1] * 0.59 + data[i + 2] * 0.11;
    return light / 1024 < 45;
  }
}
