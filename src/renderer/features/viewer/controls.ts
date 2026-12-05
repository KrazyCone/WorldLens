import { Vector3, type PerspectiveCamera } from 'three';

export type CameraMode = 'fly' | 'orbit';

const MOVE_KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ShiftLeft', 'ShiftRight', 'KeyQ', 'KeyE']);

export interface PickerEvent {
  clientX: number;
  clientY: number;
}

interface ControlCallbacks {
  onPick?: (event: PickerEvent) => void;
  onFocus?: (event: PickerEvent) => void;
  onModeChange?: (mode: CameraMode) => void;
}

/**
 * Mouse and keyboard camera rig. Right-drag looks (pointer lock when the
 * browser allows it), middle-drag pans, wheel changes speed. Orbit mode
 * circles a focus point instead of flying.
 */
export class ViewerControls {
  mode: CameraMode = 'fly';
  speed = 26;
  invertY = false;
  private camera: PerspectiveCamera;
  private dom: HTMLElement;
  private callbacks: ControlCallbacks;
  private yaw = 0;
  private pitch = -0.25;
  private target = new Vector3(0, 70, 0);
  private distance = 90;
  private keys = new Set<string>();
  private dragging: 'look' | 'pan' | null = null;
  private pointer = { x: 0, y: 0, moved: 0 };
  private listeners: (() => void)[] = [];
  private disposed = false;

  constructor(camera: PerspectiveCamera, dom: HTMLElement, callbacks: ControlCallbacks = {}) {
    this.camera = camera;
    this.dom = dom;
    this.callbacks = callbacks;
    this.bind();
  }

  private bind() {
    const add = <K extends keyof HTMLElementEventMap>(
      target: HTMLElement | Document | Window,
      type: K | string,
      handler: (event: never) => void,
      options?: AddEventListenerOptions,
    ) => {
      target.addEventListener(type, handler as EventListener, options);
      this.listeners.push(() => target.removeEventListener(type, handler as EventListener, options));
    };

    add(this.dom, 'contextmenu', (event: Event) => event.preventDefault());

    add(this.dom, 'pointerdown', (event: PointerEvent) => {
      this.dom.focus();
      if (event.button === 2) {
        this.dragging = 'look';
        this.dom.setPointerCapture(event.pointerId);
        if (document.pointerLockElement !== this.dom) {
          try {
            const request = this.dom.requestPointerLock();
            if (request && typeof (request as Promise<void>).catch === 'function') {
              (request as Promise<void>).catch(() => undefined);
            }
          } catch {
            /* pointer lock is optional; drag look still works */
          }
        }
      } else if (event.button === 1) {
        this.dragging = 'pan';
        this.dom.setPointerCapture(event.pointerId);
        event.preventDefault();
      } else if (event.button === 0) {
        this.pointer = { x: event.clientX, y: event.clientY, moved: 0 };
      }
    });

    add(this.dom, 'pointermove', (event: PointerEvent) => {
      if (this.dragging === 'look') {
        this.look(event.movementX, event.movementY);
      } else if (this.dragging === 'pan') {
        this.pan(event.movementX, event.movementY);
      }
      this.pointer.moved += Math.abs(event.movementX) + Math.abs(event.movementY);
    });

    add(this.dom, 'pointerup', (event: PointerEvent) => {
      if (this.dragging && this.dom.hasPointerCapture(event.pointerId)) {
        this.dom.releasePointerCapture(event.pointerId);
      }
      if (event.button === 0 && this.pointer.moved < 5) {
        this.callbacks.onPick?.({ clientX: event.clientX, clientY: event.clientY });
      }
      if (event.button === 2) {
        if (document.pointerLockElement === this.dom) document.exitPointerLock();
      }
      this.dragging = null;
      this.pointer.moved = 0;
    });

    add(this.dom, 'wheel', (event: WheelEvent) => {
      event.preventDefault();
      if (this.mode === 'orbit') {
        this.distance = clamp(this.distance * Math.exp(event.deltaY * 0.0012), 4, 640);
      } else {
        this.speed = clamp(this.speed * Math.exp(-event.deltaY * 0.0012), 2, 320);
      }
    }, { passive: false });

    add(window, 'keydown', (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) return;
      if (MOVE_KEYS.has(event.code)) {
        this.keys.add(event.code);
        if (event.code === 'Space') event.preventDefault();
      }
      if (event.code === 'KeyO') {
        this.setMode(this.mode === 'fly' ? 'orbit' : 'fly');
        event.preventDefault();
      }
      if (event.code === 'KeyF') {
        this.callbacks.onFocus?.({ clientX: this.dom.clientWidth / 2, clientY: this.dom.clientHeight / 2 });
      }
      if (event.code === 'KeyR') {
        this.resetRequested = true;
      }
    });

    add(window, 'keyup', (event: KeyboardEvent) => {
      this.keys.delete(event.code);
    });

    add(window, 'blur', () => this.keys.clear());

    add(document, 'pointerlockchange', () => {
      if (document.pointerLockElement !== this.dom) this.dragging = null;
    });
  }

  resetRequested = false;

  private look(dx: number, dy: number) {
    const sensitivity = 0.0022;
    this.yaw -= dx * sensitivity;
    this.pitch -= dy * sensitivity * (this.invertY ? -1 : 1);
    this.pitch = clamp(this.pitch, -Math.PI / 2 + 0.02, Math.PI / 2 - 0.02);
  }

  private pan(dx: number, dy: number) {
    const distance = this.mode === 'orbit' ? this.distance : 40;
    const right = new Vector3().setFromMatrixColumn(this.camera.matrix, 0);
    const forward = new Vector3().crossVectors(this.camera.up, right).normalize();
    const scale = distance * 0.0016;
    if (this.mode === 'orbit') {
      this.target.addScaledVector(right, -dx * scale).addScaledVector(forward, dy * scale);
    } else {
      this.camera.position.addScaledVector(right, -dx * scale).addScaledVector(forward, dy * scale);
    }
  }

  setMode(mode: CameraMode) {
    if (mode === this.mode) return;
    if (mode === 'orbit') {
      const direction = new Vector3();
      this.camera.getWorldDirection(direction);
      this.distance = 80;
      this.target.copy(this.camera.position).addScaledVector(direction, this.distance);
      this.yaw = Math.atan2(direction.x, direction.z) + Math.PI;
      this.pitch = Math.asin(clamp(direction.y, -1, 1));
    } else {
      this.camera.position.copy(this.target).add(new Vector3(
        Math.sin(this.yaw) * Math.cos(this.pitch) * this.distance,
        Math.sin(-this.pitch) * this.distance,
        Math.cos(this.yaw) * Math.cos(this.pitch) * this.distance,
      ));
      this.pitch = clamp(this.pitch, -1.2, 1.2);
    }
    this.mode = mode;
    this.callbacks.onModeChange?.(mode);
  }

  setTarget(target: Vector3, teleport = true) {
    this.target.copy(target);
    if (teleport) {
      this.camera.position.set(target.x, target.y + 28, target.z + 42);
      this.yaw = 0;
      this.pitch = -0.5;
      this.distance = 70;
    }
  }

  position(): Vector3 {
    return this.camera.position;
  }

  setPosition(x: number, y: number, z: number) {
    this.target.set(x, y, z);
    this.camera.position.set(x, y + 24, z + 34);
    this.yaw = 0;
    this.pitch = -0.45;
    this.distance = 60;
  }

  update(dt: number) {
    const forward = new Vector3();
    this.camera.getWorldDirection(forward);
    const right = new Vector3().crossVectors(forward, this.camera.up).normalize();
    const move = new Vector3();
    if (this.keys.has('KeyW')) move.add(forward);
    if (this.keys.has('KeyS')) move.sub(forward);
    if (this.keys.has('KeyD')) move.add(right);
    if (this.keys.has('KeyA')) move.sub(right);
    if (this.keys.has('Space')) move.y += 1;
    if (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight')) move.y -= 1;
    if (move.lengthSq() > 0) {
      move.normalize().multiplyScalar(this.speed * dt * (this.keys.has('ControlLeft') ? 4 : 1));
      if (this.mode === 'orbit') this.target.add(move);
      else this.camera.position.add(move);
    }

    if (this.mode === 'orbit') {
      const cosPitch = Math.cos(this.pitch);
      this.camera.position.set(
        this.target.x + Math.sin(this.yaw) * cosPitch * this.distance,
        this.target.y - Math.sin(this.pitch) * this.distance,
        this.target.z + Math.cos(this.yaw) * cosPitch * this.distance,
      );
    }
    this.camera.lookAt(
      this.mode === 'orbit'
        ? this.target
        : new Vector3(
            this.camera.position.x - Math.sin(this.yaw) * Math.cos(this.pitch) * 12,
            this.camera.position.y + Math.sin(this.pitch) * 12,
            this.camera.position.z - Math.cos(this.yaw) * Math.cos(this.pitch) * 12,
          ),
    );
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const remove of this.listeners) remove();
    this.listeners = [];
    this.keys.clear();
  }
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}
