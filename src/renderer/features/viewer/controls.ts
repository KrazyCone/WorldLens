import { Vector3, type PerspectiveCamera } from 'three';

export type CameraMode = 'fly' | 'orbit';

const MOVE_KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ControlLeft', 'ControlRight', 'ShiftLeft', 'ShiftRight', 'KeyQ', 'KeyE']);

export interface PickerEvent {
  clientX: number;
  clientY: number;
}

interface ControlCallbacks {
  onPick?: (event: PickerEvent) => void;
  onFocus?: (event: PickerEvent) => void;
  onModeChange?: (mode: CameraMode) => void;
  onLockChange?: (locked: boolean) => void;
}

/**
 * Mouse and keyboard camera rig. In fly mode the cursor can be locked, so the
 * mouse looks around without holding a button, exactly like the game. Orbit
 * mode circles a focus point instead.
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
  private locked = false;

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
        event.preventDefault();
        if (this.mode === 'fly' && !this.locked) {
          // A right click both locks the cursor and starts a drag fallback, so
          // pointer lock still works if the platform refuses the request.
          this.requestLook();
          this.dragging = 'look';
          this.dom.setPointerCapture(event.pointerId);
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
      if (this.locked) {
        this.look(event.movementX, event.movementY);
        return;
      }
      if (this.dragging === 'look') {
        this.look(event.movementX, event.movementY);
      } else if (this.dragging === 'pan') {
        this.pan(event.movementX, event.movementY);
      }
      this.pointer.moved += Math.abs(event.movementX) + Math.abs(event.movementY);
    });

    add(this.dom, 'pointerup', (event: PointerEvent) => {
      if (this.locked) {
        // Esc (or another caller) releases the lock; a click must not create a
        // waypoint while the player is looking around.
        this.dragging = null;
        return;
      }
      if (this.dragging && this.dom.hasPointerCapture(event.pointerId)) {
        this.dom.releasePointerCapture(event.pointerId);
      }
      if (event.button === 0 && this.pointer.moved < 5) {
        this.callbacks.onPick?.({ clientX: event.clientX, clientY: event.clientY });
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
      if (event.code === 'Escape' && this.locked) {
        document.exitPointerLock();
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
      const next = document.pointerLockElement === this.dom;
      if (next === this.locked) return;
      this.locked = next;
      if (!next) this.dragging = null;
      this.callbacks.onLockChange?.(next);
    });

    add(document, 'pointerlockerror', () => {
      if (!this.locked) return;
      this.locked = false;
      this.dragging = null;
      this.callbacks.onLockChange?.(false);
    });
  }

  resetRequested = false;

  get isLocked() {
    return this.locked;
  }

  /** Lock the cursor for mouse look. Must be called from a user gesture. */
  requestLook() {
    if (this.disposed || this.mode !== 'fly' || this.locked) return;
    try {
      const result = this.dom.requestPointerLock() as unknown;
      if (result && typeof (result as Promise<void>).catch === 'function') {
        (result as Promise<void>).catch(() => undefined);
      }
    } catch {
      /* dragging still works when pointer lock is unavailable */
    }
  }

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
      if (this.locked) document.exitPointerLock();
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

  /** Put the camera close to a point and look straight at it. */
  setNear(x: number, y: number, z: number, distance = 9) {
    this.target.set(x, y, z);
    const offset = new Vector3(0.72, 0.5, 0.72).normalize().multiplyScalar(distance);
    this.camera.position.set(x + offset.x, y + offset.y, z + offset.z);
    const dx = x - this.camera.position.x;
    const dy = y - this.camera.position.y;
    const dz = z - this.camera.position.z;
    const length = Math.max(0.0001, Math.hypot(dx, dy, dz));
    this.yaw = Math.atan2(-dx, -dz);
    this.pitch = Math.asin(clamp(dy / length, -1, 1));
    this.distance = distance;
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
    // Left Control descends and Space rises. Shift makes the camera fly faster.
    if (this.keys.has('Space')) move.y += 1;
    if (this.keys.has('ControlLeft') || this.keys.has('ControlRight')) move.y -= 1;
    const boost = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
    if (move.lengthSq() > 0) {
      move.normalize().multiplyScalar(this.speed * (boost ? 3 : 1) * dt);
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
    if (this.locked) document.exitPointerLock();
    for (const remove of this.listeners) remove();
    this.listeners = [];
    this.keys.clear();
  }
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}
