// Only the background is refracted. All labels and controls stay in the DOM.
const optics = (() => {
  const canvas = document.getElementById("scene");
  const gl = canvas.getContext("webgl2", {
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
 uniform vec2 screenSize,textureSizePx,lightPoint;
 uniform vec4 rect,lens,light;
 uniform float radius,tint,night,solid,fit,direction;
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
    vec3 raw=textureLod(sky,uv(point),0.).rgb;
    if(radius<=0.){pixel=vec4(viewColor(raw),1.);return;}
    vec2 halfSize=rect.zw*.5;
    vec2 pos=point-rect.xy-halfSize;
    vec2 corner=abs(pos)-halfSize+radius;
    vec2 outside=max(corner,0.);
    float dist=radius-length(outside)-min(max(corner.x,corner.y),0.);
    if(dist<0.) discard;
    vec2 normal=outside/max(length(outside),.001)*sign(pos);
    // Extend the nearest edge normal past the corner radius for wide bevels.
    float side=step(corner.y,corner.x);
    normal+=vec2(side,1.-side)*sign(pos)*(1.-step(.001,length(outside)));
    float span=min(halfSize.x,halfSize.y);
    float band=min(lens.x,mix(span,span*.5,fit));
    float strength=mix(lens.y*min(1.,span/max(.01,lens.x)),min(span,lens.y),fit);
    float edge=1.-clamp(dist/max(band,.001),0.,1.);
    float bend=strength*(1.-sqrt(max(0.,1.-edge*edge)));
    vec2 base=point+pos*(lens.z/(1.-lens.z));
    vec2 ray=normal*bend;
    float sigma=light.x*(1.-edge*.92);
    float lod=log2(max(1.,sigma*min(textureSizePx.x/screenSize.x,textureSizePx.y/screenSize.y)));
    vec3 glass=sampleLens(base-ray,lod);
    if(abs(lens.w)>.0001&&edge>0.){
       glass.r=sampleLens(base-ray*(1.+lens.w*.5),lod).r;
       glass.b=sampleLens(base-ray*(1.-lens.w*.5),lod).b;
    }
    glass=viewColor(glass);
    vec3 paint=mix(vec3(.992,.998,1.),vec3(.037,.084,.14),night);
    float amount=mix(.16,.89,tint)+solid*(1.-tint);
    glass=mix(glass,paint,min(.965,amount)*(1.-edge*.50));
    vec2 lightDir=normalize(vec2(-.55,-.85)+.45*(lightPoint-point)/screenSize);
    float alignment=dot(lightDir,normal);
    float line=1.-smoothstep(.3,1.6,dist);
    float sparkle=abs(alignment*alignment*alignment)*(alignment<0.?.6:1.);
    float sheen=light.y*(line*(.35+sparkle)+edge*edge*edge*edge*edge*sparkle*.58);
    glass*=1.-light.w*edge*(.56-.4*alignment)-light.z*line*(1.-direction*alignment*alignment)*.65;
    glass=mix(glass,vec3(1.),clamp(sheen,0.,1.));
    pixel=vec4(mix(viewColor(raw),glass,smoothstep(0.,.8,dist)),1.);
 }`;
  let program,
    pending,
    available = false;
  const mouse = [0, 0];
  const source = new Image();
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
    program = gl.createProgram();
    gl.attachShader(program, compile(gl.VERTEX_SHADER, vertex));
    gl.attachShader(program, compile(gl.FRAGMENT_SHADER, fragment));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS))
      throw Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    const corner = gl.getAttribLocation(program, "uvInput");
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]),
      gl.STATIC_DRAW,
    );
    gl.enableVertexAttribArray(corner);
    gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
    for (const name of [
      "rect",
      "screenSize",
      "textureSizePx",
      "radius",
      "night",
      "lens",
      "light",
      "lightPoint",
      "tint",
      "fit",
      "solid",
      "direction",
    ]) {
      uniforms[name] = gl.getUniformLocation(program, name);
    }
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
    available = true;
    document.documentElement.classList.add("gpu");
    document.body.style.removeProperty("background-image");
    window.dispatchEvent(new Event("opticsready"));
    schedule();
  }
  function draw() {
    pending = 0;
    if (!available) return;
    const ratio = Math.min(devicePixelRatio, 1.6);
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    if (
      canvas.width !== Math.round(w * ratio) ||
      canvas.height !== Math.round(h * ratio)
    ) {
      canvas.width = Math.round(w * ratio);
      canvas.height = Math.round(h * ratio);
      gl.viewport(0, 0, canvas.width, canvas.height);
    }
    gl.uniform2f(uniforms.screenSize, w, h);
    gl.uniform1f(
      uniforms.night,
      Number(document.body.classList.contains("night")),
    );
    gl.uniform2f(uniforms.lightPoint, ...mouse);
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
    gl.uniform1f(uniforms.radius, 0);
    gl.uniform4f(uniforms.rect, 0, 0, w, h);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    for (const el of document.querySelectorAll("[data-glass]")) {
      const box = el.getBoundingClientRect();
      if (!box.width || box.bottom < 0 || box.top > h) continue;
      const r = Math.min(
        parseFloat(getComputedStyle(el).borderRadius),
        box.height / 2,
        box.width / 2,
      );
      gl.uniform1f(uniforms.radius, r);
      gl.uniform1f(uniforms.solid, Number(el.dataset.glass));
      gl.uniform4f(uniforms.rect, box.x, box.y, box.width, box.height);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
  }
  function schedule() {
    if (!pending) pending = requestAnimationFrame(draw);
  }
  function save() {
    try {
      localStorage.setItem("yarnpilot.lens.v1", JSON.stringify(settings));
    } catch {}
    schedule();
  }
  const fallback = () => {
    available = false;
    document.documentElement.classList.remove("gpu");
    document.body.style.backgroundImage = "url(" + source.src + ")";
    window.dispatchEvent(new Event("opticsready"));
  };
  source.onload = () => {
    if (!gl) return fallback();
    try {
      init();
    } catch (error) {
      fallback();
      console.warn(error);
    }
  };
  source.src = window.alpineTexture;
  canvas.addEventListener("webglcontextlost", (e) => {
    e.preventDefault();
    fallback();
  });
  canvas.addEventListener("webglcontextrestored", init);
  addEventListener("resize", schedule);
  addEventListener("scroll", schedule, { passive: true });
  addEventListener("pointermove", (e) => {
    if (
      e.pointerType !== "mouse" ||
      matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return;
    if (Math.abs(e.clientX - mouse[0]) + Math.abs(e.clientY - mouse[1]) < 16)
      return;
    mouse[0] = e.clientX;
    mouse[1] = e.clientY;
    schedule();
  });
  const observer = new ResizeObserver(schedule);
  observer.observe(document.getElementById("workspace"));
  document.fonts.ready.then(schedule);
  return {
    settings,
    presets,
    schedule,
    save,
    get available() {
      return available;
    },
  };
})();
