/**
 * Reads pixels from a WebXR XRCamera WebGLTexture into a reusable RGBA Uint8ClampedArray
 * using a dedicated offscreen FBO + fullscreen quad shader, while preserving all
 * Three.js WebGL bindings and state.
 */
export interface CameraPixelBuffer {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

const VERT_SRC = `#version 300 es
in vec2 aPos;
out vec2 vUv;
void main() {
  // Flip Y so gl.readPixels row 0 maps to top of the camera image for ImageData/jsQR
  vUv = vec2(aPos.x * 0.5 + 0.5, 0.5 - aPos.y * 0.5);
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

const FRAG_SRC = `#version 300 es
precision mediump float;
uniform sampler2D uCameraTex;
in vec2 vUv;
out vec4 outColor;
void main() {
  outColor = texture(uCameraTex, vUv);
}`;

const MAX_READ_DIMENSION = 720;

export class XRCameraFrameReader {
  private gl: WebGL2RenderingContext;
  private program: WebGLProgram | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private vbo: WebGLBuffer | null = null;
  private fbo: WebGLFramebuffer | null = null;
  private targetTex: WebGLTexture | null = null;
  private uTexLoc: WebGLUniformLocation | null = null;

  private width = 0;
  private height = 0;
  private pixels: Uint8ClampedArray | null = null;
  private initialized = false;
  private failed = false;

  constructor(gl: WebGL2RenderingContext) {
    this.gl = gl;
  }

  private ensureProgram(): boolean {
    if (this.initialized) return !this.failed;
    this.initialized = true;

    const gl = this.gl;
    const vs = gl.createShader(gl.VERTEX_SHADER);
    const fs = gl.createShader(gl.FRAGMENT_SHADER);
    if (!vs || !fs) {
      this.failed = true;
      return false;
    }

    gl.shaderSource(vs, VERT_SRC);
    gl.compileShader(vs);
    gl.shaderSource(fs, FRAG_SRC);
    gl.compileShader(fs);

    if (
      !gl.getShaderParameter(vs, gl.COMPILE_STATUS) ||
      !gl.getShaderParameter(fs, gl.COMPILE_STATUS)
    ) {
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      this.failed = true;
      return false;
    }

    const prog = gl.createProgram();
    if (!prog) {
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      this.failed = true;
      return false;
    }
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);

    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      gl.deleteProgram(prog);
      this.failed = true;
      return false;
    }

    this.program = prog;
    this.uTexLoc = gl.getUniformLocation(prog, 'uCameraTex');

    const prevVao = gl.getParameter(gl.VERTEX_ARRAY_BINDING);
    const prevBuf = gl.getParameter(gl.ARRAY_BUFFER_BINDING);

    const vao = gl.createVertexArray();
    const vbo = gl.createBuffer();
    if (!vao || !vbo) {
      this.failed = true;
      return false;
    }

    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
      gl.STATIC_DRAW,
    );

    const posLoc = gl.getAttribLocation(prog, 'aPos');
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

    gl.bindVertexArray(prevVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, prevBuf);

    this.vao = vao;
    this.vbo = vbo;
    this.fbo = gl.createFramebuffer();
    this.targetTex = gl.createTexture();

    return true;
  }

  private ensureTargetSize(camWidth: number, camHeight: number): void {
    const scale = Math.min(1, MAX_READ_DIMENSION / Math.max(camWidth, camHeight));
    const w = Math.max(64, Math.round(camWidth * scale));
    const h = Math.max(64, Math.round(camHeight * scale));

    if (w === this.width && h === this.height && this.pixels) {
      return;
    }

    const gl = this.gl;
    this.width = w;
    this.height = h;
    this.pixels = new Uint8ClampedArray(w * h * 4);

    const prevTex = gl.getParameter(gl.TEXTURE_BINDING_2D);
    const prevFbo = gl.getParameter(gl.FRAMEBUFFER_BINDING);

    gl.bindTexture(gl.TEXTURE_2D, this.targetTex);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      w,
      h,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      null,
    );
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.framebufferTexture2D(
      gl.FRAMEBUFFER,
      gl.COLOR_ATTACHMENT0,
      gl.TEXTURE_2D,
      this.targetTex,
      0,
    );

    gl.bindTexture(gl.TEXTURE_2D, prevTex);
    gl.bindFramebuffer(gl.FRAMEBUFFER, prevFbo);
  }

  public readCameraPixels(
    cameraTexture: WebGLTexture,
    camWidth: number,
    camHeight: number,
  ): CameraPixelBuffer | null {
    if (!this.ensureProgram() || !this.program || !this.fbo || !this.vao) {
      return null;
    }

    this.ensureTargetSize(camWidth, camHeight);
    if (!this.pixels) return null;

    const gl = this.gl;

    // Save GL state touched by this pass
    const prevFbo = gl.getParameter(gl.FRAMEBUFFER_BINDING);
    const prevViewport = gl.getParameter(gl.VIEWPORT) as Int32Array;
    const prevProgram = gl.getParameter(gl.CURRENT_PROGRAM);
    const prevVao = gl.getParameter(gl.VERTEX_ARRAY_BINDING);
    const prevActiveTex = gl.getParameter(gl.ACTIVE_TEXTURE);
    const prevTex0 = gl.getParameter(gl.TEXTURE_BINDING_2D);
    const wasDepth = gl.isEnabled(gl.DEPTH_TEST);
    const wasBlend = gl.isEnabled(gl.BLEND);
    const wasCull = gl.isEnabled(gl.CULL_FACE);
    const wasScissor = gl.isEnabled(gl.SCISSOR_TEST);

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.viewport(0, 0, this.width, this.height);

    if (wasDepth) gl.disable(gl.DEPTH_TEST);
    if (wasBlend) gl.disable(gl.BLEND);
    if (wasCull) gl.disable(gl.CULL_FACE);
    if (wasScissor) gl.disable(gl.SCISSOR_TEST);

    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, cameraTexture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.uniform1i(this.uTexLoc, 0);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.readPixels(
      0,
      0,
      this.width,
      this.height,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      this.pixels,
    );

    // Restore GL state
    if (wasDepth) gl.enable(gl.DEPTH_TEST);
    if (wasBlend) gl.enable(gl.BLEND);
    if (wasCull) gl.enable(gl.CULL_FACE);
    if (wasScissor) gl.enable(gl.SCISSOR_TEST);

    gl.bindTexture(gl.TEXTURE_2D, prevTex0);
    gl.activeTexture(prevActiveTex);
    gl.bindVertexArray(prevVao);
    gl.useProgram(prevProgram);
    gl.bindFramebuffer(gl.FRAMEBUFFER, prevFbo);
    gl.viewport(
      prevViewport[0],
      prevViewport[1],
      prevViewport[2],
      prevViewport[3],
    );

    return {
      data: this.pixels,
      width: this.width,
      height: this.height,
    };
  }

  public dispose(): void {
    const gl = this.gl;
    if (this.program) gl.deleteProgram(this.program);
    if (this.vao) gl.deleteVertexArray(this.vao);
    if (this.vbo) gl.deleteBuffer(this.vbo);
    if (this.fbo) gl.deleteFramebuffer(this.fbo);
    if (this.targetTex) gl.deleteTexture(this.targetTex);
    this.program = null;
    this.vao = null;
    this.vbo = null;
    this.fbo = null;
    this.targetTex = null;
    this.pixels = null;
  }
}
