// Only the background is refracted. All labels and controls stay in the DOM.
window.optics = (() => {
  const canvas = document.getElementById("scene");
  const backdrop = document.getElementById("alpine-world") || document.body;
  let gl, external = null;
  const context = () => canvas.getContext("webgl2", {
    antialias: false,
    alpha: false,
    depth: false,
  });
  const defaults = {
    refractionHeight: 14,
    refractionAmount: 52,
    backdropShrink: 0.02,
    dispersion: -0.1,
    frost: 8,
    refractionFitsShape: true,
    highlight: 0.94,
    contourStrength: 0.38,
    contourDirectionality: 0.77,
    bevelShadowStrength: 0.055,
    tintAmount: 0.44,
  };
  const presets = [
    defaults,
    {
      ...defaults,
      refractionHeight: 20,
      refractionAmount: 60,
      backdropShrink: 0,
      dispersion: 0,
      frost: 4.5,
      highlight: 0.6,
      contourStrength: 0.43,
      bevelShadowStrength: 0.036,
      tintAmount: 0,
    },
    {
      ...defaults,
      refractionHeight: 20,
      refractionAmount: 50,
      refractionFitsShape: false,
      contourDirectionality: 1,
      backdropShrink: 0,
      dispersion: 0,
      frost: 0,
      highlight: 0.6,
      contourStrength: 0.36,
      bevelShadowStrength: 0,
      tintAmount: 0,
    },
    {
      ...defaults,
      refractionHeight: 8,
      refractionAmount: 34.5,
      backdropShrink: 0,
      dispersion: -0.06,
      frost: 0,
      contourStrength: 0.08,
      bevelShadowStrength: 0,
      tintAmount: 0,
    },
  ];
  const settings = { ...defaults };
  try {
    const saved = JSON.parse(localStorage.getItem("yarnpilot.lens.v1"));
    for (const key of Object.keys(defaults)) {
      if (typeof saved?.[key] === typeof defaults[key])
        settings[key] = saved[key];
    }
  } catch {}
  const vertex = `#version 300 es
 uniform vec4 rect;
 uniform vec2 screenSize;
 in vec2 uvInput;
 out vec2 point;
 void main(){
    vec2 uv=uvInput;
    point=rect.xy+rect.zw*uv;
    gl_Position=vec4((point/screenSize*2.-1.)*vec2(1,-1),0,1);
 }`;
  const fragment = `#version 300 es
 precision highp float;
 in vec2 point;
 out vec4 pixel;
 uniform sampler2D sky;
 uniform vec2 screenSize,textureSizePx;
 uniform vec4 rect,lens,light;
 uniform float radius,tint,night,solid,fit,direction,control;
 vec2 uv(vec2 pos){
    float scale=max(screenSize.x/textureSizePx.x,screenSize.y/textureSizePx.y);
    return .5+(pos-screenSize*.5)/(textureSizePx*scale);
 }
 vec3 viewColor(vec3 raw){
    vec3 morning=mix(raw,vec3(.89,.96,1.),.07);
    vec3 evening=pow(raw,vec3(1.28))*vec3(.27,.39,.55)+vec3(.016,.034,.074);
    return mix(morning,evening,night);
 }
 vec3 sampleLens(vec2 pos,float lod){
    vec2 tc=uv(pos);
    vec2 d=exp2(lod)*.48/textureSizePx;
    vec3 color=textureLod(sky,tc,lod).rgb*2.;
    color+=textureLod(sky,tc+vec2(d.x,d.y),lod).rgb;
    color+=textureLod(sky,tc-vec2(d.x,d.y),lod).rgb;
    color+=textureLod(sky,tc+vec2(-d.x,d.y),lod).rgb;
    color+=textureLod(sky,tc+vec2(d.x,-d.y),lod).rgb;
    return color/6.;
 }
 void main(){
    if(radius<=0.){pixel=vec4(viewColor(textureLod(sky,uv(point),0.).rgb),1.);return;}
    vec2 halfSize=rect.zw*.5;
    vec2 pos=point-rect.xy-halfSize;
    vec2 corner=abs(pos)-halfSize+radius;
    vec2 outside=max(corner,0.);
    float dist=radius-length(outside)-min(max(corner.x,corner.y),0.);
    if(dist<0.) discard;
    vec3 paint=mix(vec3(.992,.998,1.),vec3(.037,.084,.14),night);
    float paper=clamp(.53+solid*.37+tint*.30,.63,.96);
    float amount=mix(paper,clamp(.09+.57*tint+solid*.38,.08,.82),control);
    vec2 base=point+pos*(lens.z/(1.-lens.z));
    float scale=min(textureSizePx.x/screenSize.x,textureSizePx.y/screenSize.y);
    // The large flat area has no displacement, dispersion or rim lighting.
    if(control<.5 && dist>=max(10.,lens.x*.58)){
       float level=log2(max(1.,light.x*1.7*scale));
       pixel=vec4(mix(viewColor(sampleLens(base,level)),paint,paper),1.);
       return;
    }
    vec2 normal=outside/max(length(outside),.001)*sign(pos);
    // Extend the nearest edge normal past the corner radius for wide bevels.
    float side=step(corner.y,corner.x);
    normal+=vec2(side,1.-side)*sign(pos)*(1.-step(.001,length(outside)));
    float span=min(halfSize.x,halfSize.y);
    float band=min(lens.x * mix(.58,1.,control),mix(span,span*.5,fit));
    float strength=mix(lens.y*min(1.,span/max(.01,lens.x)),min(span,lens.y),fit);
    float edge=1.-clamp(dist/max(band,.001),0.,1.);
    // Only the floating controls get the deep bevel. Keep the data plane calm.
    float bend=strength*mix(.18,1.58,control)*(1.-sqrt(max(0.,1.-edge*edge)));
    vec2 ray=normal*bend;
    float sigma=light.x*mix(1.7,.68,control)*(1.-edge*.94);
    float lod=log2(max(1.,sigma*scale));
    vec3 glass=sampleLens(base-ray,lod);
    if(abs(lens.w)>.0001&&edge>0.){
       glass.r=sampleLens(base-ray*(1.+lens.w*.5),lod).r;
       glass.b=sampleLens(base-ray*(1.-lens.w*.5),lod).b;
    }
    glass=mix(viewColor(glass),paint,amount*(1.-edge*mix(.09,.72,control)));
    float alignment=dot(normalize(vec2(-.6,-.85)),normal);
    float line=1.-smoothstep(.45,1.8,dist);
    float rim=exp(-.72*(dist-3.2)*(dist-3.2));
    float sparkle=pow(abs(alignment),3.)*(alignment<0.?.58:1.);
    float sheen=light.y*(line*(.32+sparkle)+edge*edge*edge*sparkle*.45);
    sheen*=mix(.46,1.,control);
    sheen+=light.y*control*(rim*.18*max(0.,-alignment));
    glass*=1.-light.w*edge*(.48-.35*alignment)-light.z*line*(1.-direction*alignment*alignment)*.59;
    glass+=control*edge*edge*vec3(-.068,.012,.063)*alignment;
    glass=mix(glass,vec3(1.),clamp(sheen,0.,1.));
    vec3 raw=textureLod(sky,uv(point),0.).rgb;
    pixel=vec4(mix(viewColor(raw),glass,smoothstep(0.,.8,dist)),1.);
 }`;
  let pending = 0;
  let available = false;
  let preview = false;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let shade, fade, lastScene;
  function sameLayer(layer, previous) {
    const { box, radius, control, solid } = layer;
    return (
      radius === previous.radius &&
      solid === previous.solid &&
      control === previous.control &&
      box.x === previous.box.x &&
      box.y === previous.box.y &&
      box.width === previous.box.width &&
      box.height === previous.box.height
    );
  }
  function stopFade() {
    if (!fade) return;
    fade.effect.target.remove();
    fade.cancel();
    fade = undefined;
  }
  // WebGL's drawing buffer is transient. Copy the old endpoint in the same
  // frame, then let the compositor fade it without running the shader again.
  function fadePrevious() {
    const copy = document.createElement("canvas");
    copy.className = "scene-fade";
    copy.setAttribute("aria-hidden", "true");
    copy.width = canvas.width;
    copy.height = canvas.height;
    const ctx = copy.getContext("2d", { alpha: false });
    if (!ctx) return;
    ctx.drawImage(canvas, 0, 0);
    canvas.after(copy);
    fade = copy.animate(
      // DOM text has already switched colors. Keep it legible over both themes.
      { opacity: [0.4, 0] },
      { duration: 275, easing: "cubic-bezier(.18,.79,.28,1)" },
    );
    fade.onfinish = () => {
      if (fade?.effect.target === copy) stopFade();
    };
  }
  const source = new Image();
  function preloadWallpaper() {
    if (source.src) return;
    source.src = window.alpineTexture;
    // Decode only the built-in image. No Alpine GPU context is needed here.
    source.decode().catch(() => {});
  }
  function compile(type, code) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, code);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
      throw Error(gl.getShaderInfoLog(shader));
    return shader;
  }
  const uniforms = {};
  function init() {
    const p = gl.createProgram();
    gl.attachShader(p, compile(gl.VERTEX_SHADER, vertex));
    gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fragment));
    gl.bindAttribLocation(p, 0, "uvInput");
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS))
      throw Error(gl.getProgramInfoLog(p));
    for (const key of [
      "rect",
      "screenSize",
      "textureSizePx",
      "radius",
      "night",
      "lens",
      "light",
      "tint",
      "fit",
      "solid",
      "direction",
      "control",
    ])
      uniforms[key] = gl.getUniformLocation(p, key);
    gl.useProgram(p);
    const corner = 0;
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]),
      gl.STATIC_DRAW,
    );
    gl.enableVertexAttribArray(corner);
    gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    for (const wrap of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
      gl.texParameteri(gl.TEXTURE_2D, wrap, gl.CLAMP_TO_EDGE);
    gl.texParameteri(
      gl.TEXTURE_2D,
      gl.TEXTURE_MIN_FILTER,
      gl.LINEAR_MIPMAP_LINEAR,
    );
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.uniform2f(uniforms.textureSizePx, source.width, source.height);
    shade = lastScene = undefined;
    available = true;
    // Keep the preview visible until the canvas has real pixels.
    if (backdrop.style.backgroundImage) canvas.style.visibility = "hidden";
    document.documentElement.classList.add("gpu");
    schedule();
    window.dispatchEvent(new Event("opticsready"));
  }
  function draw() {
    pending = 0;
    if (external !== null || !available) return;
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    if (!w || !h) return;
    // Bound the number of pixels rendered on high-DPI displays.
    const ratio = Math.min(devicePixelRatio, 1.6, Math.sqrt(3500000 / (w * h)));
    const width = Math.round(w * ratio);
    const height = Math.round(h * ratio);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const target = Number(document.body.classList.contains("night"));
    const blend =
      shade !== undefined &&
      shade !== target &&
      !reduced.matches &&
      canvas.animate &&
      !document.hidden;
    const layers = [];
    for (const el of panels) {
      const box = el.getBoundingClientRect();
      if (!box.width || box.bottom < 0 || box.top > h) continue;
      layers.push({
        box,
        radius: Math.min(
          parseFloat(getComputedStyle(el).borderRadius),
          box.height / 2,
          box.width / 2,
        ),
        solid: Number(el.dataset.glass),
        control: Number(el.matches("[data-lens], nav, .tune, .appearance")),
      });
    }
    // A React commit and its ResizeObservers often describe the exact same
    // frame. Avoid uploading uniforms and drawing the whole viewport twice.
    if (
      lastScene &&
      target === shade &&
      lastScene.w === w &&
      lastScene.h === h &&
      lastScene.width === width &&
      lastScene.height === height &&
      lastScene.layers.length === layers.length &&
      layers.every((layer, i) => sameLayer(layer, lastScene.layers[i]))
    )
      return;
    lastScene = { w, h, width, height, layers };
    stopFade();
    gl.viewport(0, 0, width, height);
    gl.uniform2f(uniforms.screenSize, w, h);
    gl.uniform4f(
      uniforms.lens,
      settings.refractionHeight,
      settings.refractionAmount,
      settings.backdropShrink,
      settings.dispersion,
    );
    gl.uniform4f(
      uniforms.light,
      settings.frost,
      settings.highlight,
      settings.contourStrength,
      settings.bevelShadowStrength,
    );
    gl.uniform1f(uniforms.tint, settings.tintAmount);
    gl.uniform1f(uniforms.direction, settings.contourDirectionality);
    gl.uniform1f(uniforms.fit, Number(settings.refractionFitsShape));
    function paint(night) {
      gl.uniform1f(uniforms.night, night);
      gl.uniform1f(uniforms.radius, 0);
      gl.uniform4f(uniforms.rect, 0, 0, w, h);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      for (const { box, radius, solid, control } of layers) {
        gl.uniform1f(uniforms.radius, radius);
        gl.uniform1f(uniforms.solid, solid);
        gl.uniform1f(uniforms.control, control);
        gl.uniform4f(uniforms.rect, box.x, box.y, box.width, box.height);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }
    }
    if (blend) {
      paint(shade);
      fadePrevious();
    }
    shade = target;
    paint(target);
    if (canvas.style.visibility === "hidden") {
      canvas.style.removeProperty("visibility");
      backdrop.style.removeProperty("background-image");
    }
  }
  function schedule() {
    if (external === null && available && !pending) pending = requestAnimationFrame(draw);
  }
  function save() {
    lastScene = undefined;
    stopFade();
    try {
      localStorage.setItem("yarnpilot.lens.v1", JSON.stringify(settings));
    } catch {}
    schedule();
  }
  const fallback = () => {
    stopFade();
    available = false;
    document.documentElement.classList.remove("gpu");
    backdrop.style.backgroundImage = "url(" + source.src + ")";
    window.dispatchEvent(new Event("opticsready"));
  };
  source.onerror = () => {
    if (external === null) fallback();
  };
  source.onload = () => {
    if (external !== null) return;
    // The first WebGL context and texture upload can block the entire
    // transition. The decoded wallpaper is enough until the fade settles.
    if (preview || !source.naturalWidth) return fallback();
    gl = context();
    if (!gl) return fallback();
    try {
      init();
    } catch (error) {
      fallback();
      console.warn(error);
    }
  };
  // The app can use another renderer while keeping the same inspector and
  // preferences. Do not allocate the Alpine context or draw both scenes.
  function useExternalRenderer(ready, defer = false) {
    external = ready;
    preview = defer && !available;
    stopFade();
    if (external !== null || defer) lastScene = undefined;
    if (ready === null) {
      document.documentElement.classList.toggle("gpu", available);
      if (!source.src) source.src = window.alpineTexture;
      else if (gl && !gl.isContextLost() && available) {
        schedule();
        window.dispatchEvent(new Event("opticsready"));
      }
      else if (source.complete) source.onload();
      return;
    }
    document.documentElement.classList.toggle("gpu", ready);
    backdrop.style.removeProperty("background-image");
    window.dispatchEvent(new Event("opticsready"));
  }
  if (!canvas.hasAttribute("data-defer-alpine"))
    addEventListener("DOMContentLoaded", () => useExternalRenderer(null), { once: true });
  canvas.addEventListener("webglcontextlost", (e) => {
    e.preventDefault();
    available = false;
    if (external === null) fallback();
  });
  canvas.addEventListener("webglcontextrestored", () => { if (external === null) init(); });
  function reposition() {
    stopFade();
    schedule();
  }
  addEventListener("resize", reposition);
  addEventListener("scroll", reposition, { passive: true });
  // Move a clipped highlight only on the control under the mouse.
  const light = document.createElement("span");
  const highlight = document.createElement("span");
  light.className = "lens-light";
  light.setAttribute("aria-hidden", "true");
  light.append(highlight);
  let origin, lastX;
  function dim() {
    light.remove();
    lastX = undefined;
  }
  addEventListener("pointermove", (event) => {
    if (event.pointerType !== "mouse" || reduced.matches) return;
    const target = event.target.closest?.("[data-lens], .tide .metric, .tide .pair > .panel");
    if (light.parentNode !== target) {
      dim();
      if (!target) return;
      origin = target.getBoundingClientRect().left;
      target.append(light);
    }
    if (!target || Math.abs(event.clientX - lastX) < 2) return;
    lastX = event.clientX;
    highlight.style.transform =
      "translate3d(" + (lastX - origin - 94) + "px,0,0)";
  });
  document.addEventListener("pointerleave", dim);
  addEventListener("blur", dim);
  addEventListener("scroll", dim, { passive: true });
  addEventListener("resize", dim);
  reduced.addEventListener("change", () => {
    dim();
    stopFade();
  });
  // A preview may grow beside a taller list without resizing the workspace.
  // Watch individual panels too, including panels replaced during navigation.
  const workspace = document.getElementById("workspace");
  const observer = new ResizeObserver(schedule);
  observer.observe(workspace);
  let panels = new Set();
  function syncPanels() {
    // CSS reading surfaces already frost the live wallpaper. Painting a
    // second, opaque panel underneath makes them flash white at handover.
    const current = new Set(workspace.querySelectorAll("[data-glass]:not([data-css-glass] *)"));
    for (const el of panels) {
      if (!current.has(el)) {
        observer.unobserve(el);
        schedule();
      }
    }
    for (const el of current) {
      if (!panels.has(el)) observer.observe(el, { box: "border-box" });
    }
    panels = current;
  }
  // Changes to a number, an icon or a tooltip never add a glass layer.
  function affectsPanels(nodes) {
    for (const node of nodes) {
      if (
        node instanceof HTMLElement &&
        (node.hasAttribute("data-glass") || node.querySelector("[data-glass]"))
      )
        return true;
    }
    return false;
  }
  new MutationObserver((records) => {
    if (
      records.some(
        (r) => affectsPanels(r.addedNodes) || affectsPanels(r.removedNodes),
      )
    )
      syncPanels();
  }).observe(workspace, { childList: true, subtree: true });
  syncPanels();
  document.fonts.ready.then(schedule);
  return {
    settings,
    presets,
    preloadWallpaper,
    schedule,
    save,
    useExternalRenderer,
    get available() {
      return external ?? available;
    },
  };
})();
