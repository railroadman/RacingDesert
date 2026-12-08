// Keyboard input -> car controls (SPEC.md §14 controls).
export class Input {
  constructor() {
    this.down = new Set();
    this.pressed = new Set();
    this._kd = (e) => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
      if (!this.down.has(e.code)) this.pressed.add(e.code);
      this.down.add(e.code);
    };
    this._ku = (e) => this.down.delete(e.code);
    this._blur = () => this.down.clear();
    window.addEventListener('keydown', this._kd);
    window.addEventListener('keyup', this._ku);
    window.addEventListener('blur', this._blur);
  }

  /** True once per key press. */
  hit(code) {
    if (this.pressed.has(code)) { this.pressed.delete(code); return true; }
    return false;
  }

  endFrame() { this.pressed.clear(); }

  /** Fill car controls from the keyboard. */
  apply(c) {
    const d = this.down;
    c.throttle = d.has('KeyW') || d.has('ArrowUp') ? 1 : 0;
    c.brake = d.has('KeyS') || d.has('ArrowDown') ? 1 : 0;
    c.steer = (d.has('KeyD') || d.has('ArrowRight') ? 1 : 0) - (d.has('KeyA') || d.has('ArrowLeft') ? 1 : 0);
    c.handbrake = d.has('Space');
    c.nitro = d.has('ShiftLeft') || d.has('ShiftRight');
    c.fireMG = d.has('KeyJ');
    c.fireRocket = d.has('KeyK');
    c.dropMine = d.has('KeyL');
    c.dropSpikes = d.has('Semicolon');
  }

  dispose() {
    window.removeEventListener('keydown', this._kd);
    window.removeEventListener('keyup', this._ku);
    window.removeEventListener('blur', this._blur);
  }
}
