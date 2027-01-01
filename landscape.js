/* Trail Atlas. All distances are in world units. The terrain, walking tracks
   and forest stay in place while the lens moves between the four scales. */
(() => {
  const T = window.THREE;
  const { abs, min, max, sin, cos, floor, sqrt, atan, exp, PI, hypot } = Math;
  const V = (x, y, z) => new T.Vector3(x, y, z);
  const clamp = (x) => min(1, max(0, x));
  const mix = (a, b, x) => a + (b - a) * x;
  const smooth = (x) => clamp(x) ** 2 * (3 - 2 * clamp(x));
  const random = (seed) => () =>
    (seed = (seed * 16807) % 2147483647) / 2147483647;
  const rng = random(1977);
  const noiseTable = Float32Array.from({ length: 65536 }, () => rng() * 2 - 1);
  function noise(x, z) {
    const i = floor(x),
      j = floor(z),
      a = smooth(x - i),
      b = smooth(z - j);
    const k = (i + j * 257) & 65535;
    return mix(
      mix(noiseTable[k], noiseTable[(k + 1) & 65535], a),
      mix(noiseTable[(k + 257) & 65535], noiseTable[(k + 258) & 65535], a),
      b,
    );
  }
  let regions = [0, 0, 0, 0, 0];
  const lanes = [
    [-69, -18],
    [-36, 29],
    [0, -32],
    [35, 20],
    [69, -16],
  ];
  const routeX = (i, z) =>
    lanes[i][0] +
    6.6 * sin(0.076 * z + i * 3.2) +
    1.7 * sin(0.152 * z + 1.6 * i);
  const lane = (x) => max(0, min(4, Math.round(x / 35) + 2));
  // A quarter-unit distance field keeps trees and boulders off all the paths,
  // including the side trails. Build it once per repository map.
  let map = null,
    paths = [],
    distances = null,
    bridges = [];
  const grid = (x, z) =>
    (Math.round(z * 4) + 256) * 512 + Math.round(x * 4) + 256;
  function trace(plan) {
    map = plan;
    bridges = [];
    distances = null;
    paths = (plan?.lines || []).map(({ at }) =>
      Array.from({ length: 361 }, (_, i) => at(i / 360)),
    );
    if (!plan) return;
    bridges = plan.features.filter((p) => p.kind === "merge");
    distances = new Float32Array(512 * 512).fill(8);
    // Reserve room to stand behind the first stop, even for a single save.
    const approach = Array.from({ length: 23 }, (_, i) =>
      plan.path.at(-i * 0.25),
    );
    for (const line of [...paths, approach])
      for (const { x, z } of line) {
        const off = grid(x, z);
        for (let v = -15; v <= 15; v++)
          for (let u = -15; u <= 15; u++) {
            const j = off + v * 512 + u;
            distances[j] = min(distances[j], sqrt(u * u + v * v) * 0.25);
          }
      }
  }
  const pathDistance = (x, z) =>
    distances && abs(x) < 63 && abs(z) < 63 ? distances[grid(x, z)] : 8;
  const surface = (x, z) => ground(x, z, true);

  const roadHeight = (x, z) =>
    4.7 +
    sin(z * 0.081) * 0.68 +
    sin(x * 0.097) * 0.43 +
    (regions[2] === 4 ? 4 : 0);

  function ground(x, z, solid = false) {
    const edge = max(
      (abs(x) - 79) * 0.022,
      (-z - 75) * 0.023,
      (z - 127) * 0.014,
      0,
    );
    const b = noise(x * 0.028, z * 0.031);
    const ridge =
      1 -
      abs(noise(x * 0.022 + 9, z * 0.023) + 0.24 * noise(x * 0.055, z * 0.047));
    let meadow =
      4.3 +
      1.65 * sin(x * 0.102 + z * 0.042) +
      1.55 * b +
      1.1 * cos(z * 0.087 - x * 0.045) +
      0.29 * noise(x * 0.19, z * 0.19);
    const i = lane(x),
      kind = regions[i];
    const w = smooth((17.4 - abs(x - lanes[i][0])) / 6);
    const shelf = smooth((abs(x - routeX(i, z)) - 4) / 7);
    if (kind === 1)
      meadow = mix(
        meadow,
        2 +
          1.18 * b +
          0.45 * sin(z * 0.2) -
          shelf * (2.22 + 1.85 * sin(z * 0.072)),
        w,
      );
    if (kind === 2) meadow += w * (1.3 + 1.6 * shelf);
    if (kind === 3) meadow += w * (0.78 * sin(z * 0.21) + 0.14 * cos(x * 0.67));
    if (kind === 4)
      meadow += w * (3.8 + 1.05 * sin(0.12 * z) + shelf * (3 + 5 * ridge));
    if (kind === 5)
      meadow += w * shelf * (2 + 4 * abs(noise(x * 0.13, z * 0.12)));
    // A winding fjord between the two eastern ridges.
    const bed =
      abs(x - 17.5 - 2.6 * sin(z * 0.056) - 1.6 * cos(0.14 * z)) -
      3.6 -
      1.85 * cos(z * 0.077);
    const corridor = smooth((7 - abs(x - routeX(i, z))) / 3);
    let basin = mix(
      meadow * smooth((bed + 2.4) / 9) - 2.3 * (1 - smooth(bed / 4.8)),
      meadow,
      corridor,
    );
    if (map) {
      const d = pathDistance(x, z);
      const road = roadHeight(x, z);
      basin = mix(road, basin, smooth((d - 1.72) / 2.18));
      if (abs(x) < 20)
        for (const bridge of bridges) {
          const apron = hypot((x - bridge.x) * 1.2, z - bridge.z);
          if (apron < 6) basin = mix(road, basin, smooth((apron - 3.8) / 2.2));
          if (solid || (abs(x - bridge.x) > 2 && d < 1.35)) continue;
          const across = abs(z - bridge.z - 0.12 * sin((x - bridge.x) * 0.5));
          if (across < 2.35)
            basin = mix(
              -0.8,
              basin,
              smooth(
                (across - 0.97) / 1.38 +
                  (abs(x - bridge.x) - 8) *
                    0.14 *
                    Number(abs(x - bridge.x) > 8),
              ),
            );
        }
    }
    const mountain =
      10 +
      max(0, ridge) * 28 +
      7 * b +
      3 * noise(0.115 * x, 0.115 * z) +
      1.4 * noise(0.25 * x, 0.25 * z);
    return (
      mix(basin, mountain * (0.6 + min(1.7, edge * 0.46)), smooth(edge)) +
      0.045 * noise(x * 1.6, z * 1.6)
    );
  }
  function surfaceTexture(draw, size) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    draw(canvas.getContext("2d"), size);
    const tex = new T.CanvasTexture(canvas);
    tex.flipY = false;
    return tex;
  }
  // Pack path coverage (red) and soft contact shadows (green) into one
  // texture. Both fields stay fixed during flights and cost one lookup.
  function tracks(bins) {
    return surfaceTexture((ctx, size) => {
      ctx.fillStyle = "black";
      ctx.fillRect(0, 0, size, size);
      ctx.scale(size / 224, size / 224);
      ctx.translate(112, 112);
      ctx.lineJoin = ctx.lineCap = "round";
      ctx.strokeStyle = "#f00";
      ctx.lineWidth = 1.54;
      for (const line of paths) {
        ctx.beginPath();
        for (const p of line) ctx.lineTo(p.x, p.z);
        ctx.stroke();
      }
      const spot = document.createElement("canvas");
      spot.width = spot.height = 64;
      const brush = spot.getContext("2d");
      const falloff = brush.createRadialGradient(32, 32, 0, 32, 32, 32);
      falloff.addColorStop(0, "#00ff00");
      falloff.addColorStop(0.44, "#006400");
      falloff.addColorStop(1, "#000");
      brush.fillStyle = falloff;
      brush.fillRect(0, 0, 64, 64);
      ctx.globalCompositeOperation = "lighter";
      for (const kind of ["ROCK", "BIRCH", "BARK", "BASALT", "WOOD"]) {
        for (const [x, y, z, width, height] of bins.get(kind) || []) {
          if (width < 0.07 || height < 0.25 || abs(x) > 110 || abs(z) > 110) continue;
          const tree = kind === "BARK" || kind === "BIRCH";
          const r = tree ? width * 9 : width * 1.65;
          if (kind === "WOOD" && width > 0.3) continue;
          ctx.globalAlpha = tree ? 0.68 : 0.88;
          ctx.drawImage(spot, x - r, z - r, 2 * r, 2 * r);
        }
      }
    }, 2048);
  }
  // Irregular branch sprays are generated once, then crossed around independent
  // trunks. Alpha cutouts also go into the light's depth map.
  function needles() {
    const rand = random(721);
    return surfaceTexture((ctx, s) => {
      ctx.translate(s / 2, 0);
      ctx.lineCap = "round";
      const branch = (x, y, u, v, w, light) => {
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(u, v);
        ctx.strokeStyle = "rgb(" + light + "," + light + "," + light + ")";
        ctx.lineWidth = w;
        ctx.stroke();
      };
      ctx.scale(2, 1);
      branch(0, 22, 0, s * 0.79, 5, 90);
      for (let k = 0; k < 122; k++) {
        const t = 0.025 + 0.804 * rand(),
          y = s * t,
          dir = k % 2 ? 1 : -1;
        const length = (0.05 + 0.89 * t) * (0.39 + 0.67 * rand()) * s * 0.245;
        const droop = length * (rand() * 0.65 + 0.23);
        const b = 80 + floor(rand() * 91);
        branch(0, y, dir * length, y + droop, 1.8, b);
        for (let j = 0; j < 34; j++) {
          const f = rand(),
            x = length * f * dir,
            v = y + f * droop;
          const dx = dir * (0.045 + 0.1 * rand()) * length,
            dy = (rand() - 0.65) * length * 0.39;
          branch(x, v, x + dx, v + dy, 1.9, b + 20);
          for (let l = 0; l < 9; l++) {
            const m = rand(),
              xx = x + m * dx,
              yy = v + m * dy;
            branch(
              xx,
              yy,
              xx + dir * rand() * (length * 0.074 + 1.5),
              yy - (rand() - 0.25) * (length * 0.108 + 4),
              1.12,
              b + floor(rand() * 66),
            );
          }
        }
      }
    }, 1024);
  }
  function leaves() {
    const rand = random(624);
    return surfaceTexture((ctx, w) => {
      for (let i = 0; i < 210; i++) {
        const a = rand() * PI * 2,
          r = 0.378 * w * sqrt(rand());
        const x = w * 0.5 + r * cos(a),
          y = w * 0.5 + r * sin(a);
        for (let j = 0; j < 34; j++) {
          const u = x + (rand() - 0.5) * 0.19 * w,
            v = y + (rand() - 0.5) * 0.19 * w;
          const l = floor(90 + rand() * 135 + (w * 0.5 - v) * 0.11);
          ctx.fillStyle = "rgb(" + l + "," + l + "," + l + ")";
          ctx.beginPath();
          ctx.ellipse(
            u,
            v,
            1.2 + rand() * 3,
            2.3 + rand() * 5.8,
            rand() * PI,
            0,
            2 * PI,
          );
          ctx.fill();
        }
      }
    }, 512);
  }
  const glslNoise = `
    float hash(vec2 p){
     vec3 q=fract(p.xyx*vec3(.1031,.1030,.0973));
     q+=dot(q,q.yzx+33.33);
     return fract((q.x+q.y)*q.z);
    }
    float noise(vec2 p){
      vec2 u=fract(p);u=u*u*(3.-2.*u); vec2 a=floor(p);
      return mix(mix(hash(a),hash(a+vec2(1,0)),u.x),mix(hash(a+vec2(0,1)),hash(a+1.),u.x),u.y);
    }
  `;
  const vertex = `
    varying vec3 P, N; varying vec2 U; varying float tone;
    void main(){
      vec4 v=vec4(position,1.);N=normal;U=uv;tone=1.;
      #ifdef USE_INSTANCING
        v=instanceMatrix*v;
        mat3 basis=mat3(instanceMatrix);
        vec3 scales=vec3(dot(basis[0],basis[0]),dot(basis[1],basis[1]),dot(basis[2],basis[2]));
        N=normalize(basis*(normal/scales));
        tone=.77+.35*fract(17.71*instanceMatrix[3].x);
      #endif
      P=(modelMatrix*v).xyz;
      gl_Position=projectionMatrix*viewMatrix*vec4(P,1.);
    }
  `;
  const fragment = `
    varying vec3 P,N;varying vec2 U; varying float tone;
    uniform float regions[5];uniform vec3 sun;uniform mat4 lightVP;uniform float baking, detail;
    uniform sampler2D sunDepth,tracks,needles,leaves;
    ${glslNoise}
    float vis(vec2 uv,float z){
      return step(z,texture2D(sunDepth,uv).r);
    }
    float sunlight(){
      vec3 q=(lightVP*vec4(P,1.)).xyz*.5+.5;
      if(any(greaterThan(abs(q.xy-.5),vec2(.497))))return 1.;
      float z=q.z-.00054;
      vec2 texel=q.xy*2048.-.5;
      vec2 f=fract(texel);
      vec2 origin=(floor(texel)+.5)/2048.;
      vec2 d=vec2(1./2048.,0.);
      return mix(mix(vis(origin,z),vis(origin+d.xy,z),f.x),
                 mix(vis(origin+d.yx,z),vis(origin+d.xx,z),f.x),f.y);
    }
    void main(){
      #ifdef PINE
        vec4 pine=texture2D(needles,vec2(U.x,1.-U.y));
        if(pine.a<.26)discard;
      #endif
      #ifdef LEAF
        vec4 foliage=texture2D(leaves,U);
        if(foliage.a<.32)discard;
      #endif
      if(baking>0.5){gl_FragColor=vec4(1.);return;}
      vec3 n=normalize(N);
      float light=sunlight();
      float diff=max(0.,dot(n,sun));
      float dist=length(cameraPosition-P);
      vec3 albedo=vec3(.37,.305,.24);

      float region=regions[int(clamp(floor((P.x+1.8*noise(P.xz*.29))/35.+2.5),0.,4.))];
      #ifdef GROUND
        float fine=noise(P.xz*5.)*.52+noise(P.xz*18.)*.23+noise(P.xz*1.4)*.25;
        float rough=noise(P.xz*.33)*.32+noise(P.xz*.088)*.43+noise(P.xz*.022)*.25;
        vec3 meadow=mix(vec3(.19,.235,.17),vec3(.62,.58,.345),smoothstep(.22,.79,rough));
        if(region==1.)meadow=mix(vec3(.29,.34,.245),vec3(.84,.67,.37),rough);
        if(region==2.)meadow*=vec3(.75,.84,.81);
        if(region==3.)meadow=mix(vec3(.31,.21,.095),vec3(.81,.57,.24),rough);
        if(region==5.)meadow=mix(vec3(.18,.175,.20),vec3(.47,.382,.311),rough);
        vec3 stone=mix(vec3(.175,.20,.22),vec3(.54,.52,.46),fine*.36+rough*.64);
        float rocks=smoothstep(.13,.48,1.-n.y+rough*.19+smoothstep(8.,28.,P.y)*.5);
        albedo=mix(meadow,stone,rocks);
        albedo=mix(albedo,vec3(.87,.91,.96),smoothstep(32.,39.,P.y+(n.y-.7)*23.+rough*7.));
        albedo=mix(albedo,vec3(.46,.42,.31),.58*(1.-smoothstep(.05,1.1,P.y)));
        if(region==4.)albedo=mix(albedo,vec3(.93,.967,.995),smoothstep(5.9,8.9,P.y+fine*1.8));
        vec2 p=(P.xz+112.)/224.;
        vec2 ink=texture2D(tracks,p+(fine-.5)*.00115).rg;
        float line=smoothstep(.08,.92,ink.r);
        vec3 dirt=mix(vec3(.49,.36,.24),vec3(.83,.68,.47),.63*fine+.37*rough);
        if(region==4.)dirt=mix(vec3(.55,.60,.65),vec3(.83,.86,.86),fine);
        albedo=mix(albedo,dirt,line);
        albedo*=.78+.32*fine+.12*hash(floor(P.xz*32.));
        if(dist<22.){
          // Irregular chips with lit rims, in world coordinates so they never
          // swim across the surface as the camera advances.
          vec2 cell=P.xz*vec2(12.,16.)+fine*.45;
          vec2 q=fract(cell)-.5;
          float seed=hash(floor(cell));
          q+=(vec2(seed,fract(seed*71.))-.5)*.46;
          float chip=1.-smoothstep(.11,.24,length(q));
          float grit=noise(P.xz*39.)-.5;
          float relief=chip*step(.62,seed)*(.1+q.x*2.-q.y*1.7);
          float nearWeight=1.-smoothstep(7.,22.,dist);
          albedo*=1.+nearWeight*(grit*.49+line*relief);
        }
        albedo*=1.-.53*ink.g;
        float trace=.43*smoothstep(18.,68.,dist)*smoothstep(.04,.67,ink.r);
        // Survey contours fade in on the high, steep flanks only.
        float level=P.y*.72;
        float aa=max(.001,fwidth(level));
        float contour=1.-smoothstep(.12*aa,1.04*aa,abs(fract(level+.5)-.5));
        albedo*=1.-.23*contour*smoothstep(55.,100.,dist)*(1.-smoothstep(.24,.5,aa))*(1.-line);
      #endif
      #ifdef PINE
        diff=.32+.53*abs(dot(n,sun));
        albedo=mix(vec3(.059,.113,.112),vec3(.32,.39,.235),pine.r*.97)*tone;
        albedo*=.52+.57*U.y;
        albedo+=vec3(.15,.125,.061)*pow(U.y,3.);
        if(region==4.)albedo=mix(albedo,vec3(.87,.9,.92),smoothstep(.54,.7,pine.r+.2*U.y));
        if(region==3.)albedo*=vec3(1.85,1.15,.55);
        light=.16+.84*light;
      #endif
      #ifdef BARK
        albedo=vec3(.30,.22,.165)*(.42+.92*noise(vec2(U.x*43.,P.y*2.)))*tone;
      #endif
      #ifdef LEAF
        albedo=mix(vec3(.51,.126,.035),vec3(1.,.767,.19),smoothstep(.31,.93,foliage.r*tone));
        diff=.41+.52*abs(dot(n,sun));
        light=.3+.7*light;
      #endif
      #ifdef BIRCH
        albedo=mix(vec3(.27,.197,.132),vec3(.69,.648,.542),smoothstep(.28,.42,noise(vec2(U.x*6.,P.y*18.))));
      #endif
      #ifdef BASALT
        albedo=vec3(.21,.23,.256)*tone*(.8+.3*noise(P.xz*9.+P.y));
      #endif
      #ifdef WHITE
        albedo=vec3(.95,.935,.883);
      #endif
      #ifdef WOOD
        vec2 grainUV=U*vec2(2.,12.);
        float grain=noise(grainUV+noise(U*3.)*.67)*.64+noise(grainUV*3.)*.36;
        albedo=mix(vec3(.306,.173,.088),vec3(.67,.426,.225),grain)*(.72+.28*tone);
        albedo*=.69+.31*smoothstep(.0,.035,min(min(U.x,U.y),min(1.-U.x,1.-U.y)));
      #endif
      #ifdef FLAG
        // Canvas with a stitched hem and the same white ridge as the trail mark.
        vec2 f=U*vec2(1.65,1.);
        float ridge=max(.74-1.38*abs(f.x-.56),.59-1.38*abs(f.x-.91));
        float emblem=(1.-smoothstep(.041,.062,abs(f.y-ridge)))*step(.27,f.y);
        float hem=1.-smoothstep(.006,.013,abs(min(f.y,1.-f.y)-.044));
        albedo=mix(vec3(.99,.268,.047),vec3(1.,.95,.81),max(emblem,.48*hem));
        diff=.43+.48*abs(dot(n,sun));
        light=.69+.31*light;
      #endif
      #ifdef RED
        albedo=vec3(.87,.163,.056);
      #endif
      #ifdef METAL
        albedo=vec3(.223,.24,.26);
      #endif
      #ifdef ROCK
        vec2 rock=P.xz+P.y*vec2(.63,.89);
        float mottling=.47*noise(rock*4.)+.31*noise(rock*26.)+.22*noise(rock*93.);
        albedo=mix(vec3(.17,.18,.17),vec3(.68,.63,.53),mottling)*tone;
        albedo*=.76+.38*U.y;
      #endif
      #ifdef GRASS
        diff=.57;albedo=mix(vec3(.076,.103,.042),vec3(.60,.59,.275),U.y)*tone;
      #endif
      vec3 color=albedo*(vec3(.48,.544,.64)+vec3(1.12,.85,.525)*light*(.19+diff*1.12));
      #ifdef LAMP
        float rim=smoothstep(.0,.16,min(U.y,1.-U.y));
        color=mix(vec3(.39,.183,.06),vec3(1.,.835,.43),rim);
        color+=vec3(.27,.18,.09)*pow(abs(dot(n,normalize(cameraPosition-P))),4.)*rim;
      #endif
      #ifdef GROUND
        color=mix(color,vec3(.98,.86,.67),trace);
      #endif
      #ifdef WATER
        float w=noise(P.xz*vec2(1.8,6.))*.65+noise(P.xz*vec2(.55,2.))*.35;
        color=mix(vec3(.018,.19,.211),vec3(.346,.67,.682),w*.58+light*.24);
        color+=.17*smoothstep(.73,.88,w);
      #endif
      vec3 ray=normalize(P-cameraPosition);
      float glow=pow(max(0.,dot(ray,sun)),6.);
      float fog=1.-exp(-dist*(.0022+.0012*noise(P.xz*.013))*(1.+detail*1.8));
      vec3 haze=mix(vec3(.57,.67,.741),vec3(1.,.763,.54),.11+.87*glow);
      color=mix(color,haze,fog*(.79+.21*detail));
      gl_FragColor=vec4(color,1.);
    }
  `;
  // Reconstruct the visible ray segment from scene depth, then integrate
  // sun visibility along it. The branches casting the shadows block the shafts.
  const postFragment = `
    varying vec2 vUv;
    uniform sampler2D image,depthMap,sunDepth;
    uniform vec3 sun,eye;
    uniform mat4 inverseVP,lightVP;
    uniform float detail;
    uniform vec2 pixel;
    ${glslNoise}
    void main(){
      vec2 uv=vUv;
      float depth=texture2D(depthMap,uv).x;
      vec4 world=inverseVP*vec4(uv*2.-1.,depth*2.-1.,1.);
      vec3 path=world.xyz/world.w-eye;
      vec3 dir=normalize(path);
      float mu=max(0.,dot(dir,sun));
      vec3 color=texture2D(image,uv).rgb;
      if(depth>=.999999){
        color=mix(vec3(.93,.832,.728),vec3(.33,.52,.705),smoothstep(-.09,.52,dir.y));
        vec2 clouds=dir.xz/max(.09,.08+dir.y);
        float cloud=noise(clouds*1.5)*.58+noise(clouds*3.5)*.28+noise(clouds*10.)*.14;
        color=mix(color,vec3(1.,.916,.801),smoothstep(.46,.73,cloud)*.54);
        color+=vec3(.74,.50,.23)*pow(mu,16.)+vec3(1.,.7,.45)*smoothstep(.9988,.99997,mu);
      }
      float grain=hash(gl_FragCoord.xy);
      if(detail>.001){
       // The walker stays about five units behind the selected change.
       // Only soften distant scenery. Labels are composited separately.
       float blur=smoothstep(8.,26.,length(path))*smoothstep(.4,1.,detail);
       if(blur>.01 && depth<.999999){
         vec2 r=2.25*pixel*blur;
         vec2 a=vec2(r.x*.5,r.y*.866);
         vec2 b=vec2(-a.x,a.y);
         vec3 ring=texture2D(image,uv+a).rgb+texture2D(image,uv-a).rgb+
                   texture2D(image,uv+b).rgb+texture2D(image,uv-b).rgb+
                   texture2D(image,uv+vec2(r.x,0.)).rgb+texture2D(image,uv-vec2(r.x,0.)).rgb;
         color=mix(color,ring/6.,blur*.72);
       }
       float lengthRay=min(52.,length(path));
       vec3 start=(lightVP*vec4(eye,1.)).xyz*.5+.5;
       vec3 stepRay=(lightVP*vec4(dir*lengthRay,0.)).xyz*.5/36.;
       vec3 p=start+stepRay*grain;
       float air=0.;
       for(int i=0;i<36;i++){
         float lit=step(p.z-.00025,texture2D(sunDepth,p.xy).r);
         air+=lit*exp(-float(i)*lengthRay*.00155);
         p+=stepRay;
       }
       float shafts=air*lengthRay/36.;
       float phase=.30+1.82*pow(mu,4.);
       color+=vec3(1.,.781,.476)*shafts*phase*.035*detail;
       color+=vec3(.32,.23,.097)*pow(mu,29.)*detail;
      }
      // A small highlight shoulder and fine, stationary film grain.
      color=mix(color,1.-.21*exp(-max(color-.79,vec3(0.))*4.76),step(vec3(.79),color));
      color*=1.-.24*dot(uv-.5,uv-.5);
      color+=.021*(grain-.5);
      gl_FragColor=vec4(color,1.);
    }
  `;

  // A world-space trail survey line stays visible through the canopy at
  // high altitude. Project the ribbon edges in clip space for a constant width.
  function survey(scene, uniforms) {
    const positions = [],
      directions = [],
      info = [],
      indices = [];
    paths.forEach((line, i) => {
      const length = [0];
      for (let j = 1; j < line.length; j++)
        length.push(
          length[j - 1] +
            hypot(line[j].x - line[j - 1].x, line[j].z - line[j - 1].z),
        );
      const total = length.at(-1);
      const repeat = total / Math.max(1, Math.round(total / 22));
      line.forEach(({ x, z }, j) => {
        const y = surface(x, z) + 0.05,
          base = positions.length / 3;
        positions.push(x, y, z, x, y, z);
        const a = line[max(0, j - 1)],
          b = line[min(line.length - 1, j + 1)];
        const d = [b.x - a.x, surface(b.x, b.z) - surface(a.x, a.z), b.z - a.z];
        directions.push(...d, ...d);
        const arrow = total < 7 ? -1 : (length[j] % repeat) - repeat * 0.48;
        info.push(
          -1,
          j / (line.length - 1),
          i,
          arrow,
          1,
          j / (line.length - 1),
          i,
          arrow,
        );
        if (j) indices.push(base - 2, base - 1, base, base, base - 1, base + 1);
      });
    });
    const geo = new T.BufferGeometry();
    geo.setIndex(indices);
    geo.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
    geo.setAttribute("direction", new T.Float32BufferAttribute(directions, 3));
    geo.setAttribute("surveyPoint", new T.Float32BufferAttribute(info, 4));
    const stage = new T.Float32BufferAttribute(
      new Float32Array(positions.length / 3),
      1,
    );
    geo.setAttribute("stage", stage);
    const mesh = new T.Mesh(
      geo,
      new T.ShaderMaterial({
        uniforms,
        depthTest: false,
        depthWrite: false,
        transparent: true,
        side: T.DoubleSide,
        vertexShader: `
        attribute vec4 surveyPoint;
        attribute float stage;
        varying float progress;
        attribute vec3 direction;
        varying vec4 coord;
        uniform vec2 pixel;
        uniform float selectedX, previewEnd;
        void main(){
          vec4 p=projectionMatrix*modelViewMatrix*vec4(position,1.);
          float sel=1.-smoothstep(.1,.92,abs(surveyPoint.z-selectedX));
          progress=stage;
          if(previewEnd>=0.)sel=step(0.,stage);
          float trunk=surveyPoint.z==0.?.73:0.;
          coord=vec4(surveyPoint.xy,previewEnd<0.?max(sel,trunk):sel,trunk);
          vec4 tangent=projectionMatrix*modelViewMatrix*vec4(direction,0.);
          vec2 slope=(tangent.xy*p.w-p.xy*tangent.w)/pixel;
          vec2 normal=vec2(-slope.y,slope.x)/max(length(slope),.001);
          float arrow=smoothstep(0.,.22,surveyPoint.w)*(1.-smoothstep(.22,1.65,surveyPoint.w));
          p.xy+=normal*surveyPoint.x*(4.+3.8*max(sel,trunk)+10.*arrow)*pixel*p.w;
          gl_Position=p;
        }
      `,
        fragmentShader: `
        uniform float detail,baking,previewEnd,traceHead;
        varying vec4 coord;
        varying float progress;
        void main(){
          if(baking>.5||detail>.36)discard;
          float alpha=smoothstep(.0,.015,min(coord.y,1.-coord.y))*(1.-smoothstep(.06,.36,detail));
          float d=abs(coord.x);
          float stripe=1.-smoothstep(.32,.75,d);
          float accent=coord.z;
          float flash=0.;
          if(previewEnd>=0.){
            float t=progress;
            accent*=(1.-smoothstep(traceHead-.035,traceHead+.035,t))*step(t,1.);
            flash=coord.z*(1.-smoothstep(.0,.065,abs(t-traceHead)))*step(t,1.);
            alpha*=mix(.14+coord.w*.48,1.,max(accent,flash));
          }
          vec3 color=mix(vec3(1.,.94,.82),vec3(1.,.372,.135),accent);
          color=mix(color,vec3(1.,.97,.75),flash);
          color=mix(color,vec3(.12,.15,.17),smoothstep(.59,.82,d));
          gl_FragColor=vec4(color,alpha*mix(.87,.99,coord.z)*(.23+.77*stripe)*(1.-smoothstep(.75,1.,d)));
        }
      `,
      }),
    );
    mesh.renderOrder = 9;
    scene.add(mesh);
    // A preview may span several shared segments. Assign a continuous
    // distance along just those segments, ending exactly at the chosen ref.
    return (route) => {
      if (!route) return;
      stage.array.fill(-1);
      let distance = 0;
      for (const { slot, end } of route) {
        const path = paths[slot],
          count = path.length - 1;
        const offset = slot * path.length * 2;
        for (let j = 0; j <= count; j++) {
          const p = path[j],
            q = path[Math.max(0, j - 1)];
          if (j)
            distance +=
              hypot(p.x - q.x, p.z - q.z) * clamp(end * count - j + 1);
          stage.array[offset + j * 2] = stage.array[offset + j * 2 + 1] =
            j <= end * count ? distance : -1;
        }
      }
      if (distance)
        for (let j = 0; j < stage.count; j++)
          if (stage.array[j] >= 0) stage.array[j] /= distance;
      stage.needsUpdate = true;
    };
  }
  function makeGround() {
    const coord = [];
    for (let i = -260; i <= 260; i++) {
      const r = abs(i);
      coord.push(
        Math.sign(i) *
          (r <= 200 ? r * 0.5 : 100 + (r - 200) * 1.2 + (r - 200) ** 2 * 0.084),
      );
    }
    const n = coord.length,
      vertices = new Float32Array(n * n * 3),
      faces = [];
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) {
        const k = j * n + i;
        const x = coord[i],
          z = coord[j];
        vertices[k * 3] = x;
        vertices[k * 3 + 1] = ground(x, z);
        vertices[k * 3 + 2] = z;
        if (i && j) faces.push(k - n - 1, k - 1, k, k, k - n, k - n - 1);
      }
    const geo = new T.BufferGeometry();
    geo.setAttribute("position", new T.Float32BufferAttribute(vertices, 3));
    geo.setIndex(faces);
    geo.computeVertexNormals();
    return geo;
  }
  // A folded swallowtail. Give the loose edge more slack than the hoist.
  function pennant() {
    const cloth = new T.PlaneGeometry(1, 1, 24, 8);
    const { position, uv } = cloth.attributes;
    for (let i = 0; i < position.count; i++) {
      const u = uv.getX(i), v = uv.getY(i);
      const wave = sin(8 * u + v * 0.64);
      position.setXYZ(
        i,
        u - 0.25 * max(0, 1 - abs(2 * v - 1)) * u ** 4,
        v - 0.5 + u * (wave * 0.042 - 0.075),
        u * wave * 0.14,
      );
    }
    cloth.computeVertexNormals();
    return cloth;
  }

  function fieldstone() {
    const rock = new T.IcosahedronGeometry(1, 1);
    const { position } = rock.attributes;
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
      const r = 1 + noise(x * 3 + y, z * 3 - y) * 0.18;
      position.setXYZ(i, x * r, min(0.82, y * r), z * r);
    }
    rock.computeVertexNormals();
    return rock;
  }

  function populate(scene, uniforms) {
    const rand = random(4388);
    const material = (kind) =>
      new T.ShaderMaterial({
        defines: { [kind]: 1 },
        uniforms,
        vertexShader: vertex,
        fragmentShader: fragment,
        side: T.DoubleSide,
      });
    const land = new T.Mesh(makeGround(), material("GROUND"));
    scene.add(land);
    const lake = new T.Mesh(new T.PlaneGeometry(770, 760), material("WATER"));
    lake.rotation.x = -PI / 2;
    scene.add(lake);
    const bins = new Map();
    function add(kind, x, y, z, a, b, c, turn, slant = 0) {
      if (!bins.has(kind)) bins.set(kind, []);
      bins.get(kind).push([x, y, z, a, b, c, turn, slant]);
    }
    // Variable density, including clearings at the trail intersections.
    for (let j = 0; j < 15500; j++) {
      const x = rand() * 268 - 134,
        z = rand() * 236 - 147,
        y = ground(x, z);
      const d = pathDistance(x, z),
        kind = regions[lane(x)];
      const density = [0.48, 0.22, 0.65, 0.39, 0.33, 0.31][kind];
      if (
        y < 0.42 ||
        y > 26 ||
        d < 2.85 ||
        rand() >
          density +
            0.57 * noise(x * 0.079, z * 0.079) +
            0.21 * noise(x * 0.18, z * 0.18)
      )
        continue;
      const h =
          (4.2 + rand() * 7.6) *
          (1 - 0.35 * smooth((y - 10) / 18)) *
          [1, 0.75, 1.28, 0.88, 0.83, 0.8][kind],
        w = (0.38 + rand() * 0.18) * h;
      const angle = rand() * PI;
      if (kind === 3 && rand() < 0.72) {
        add("BIRCH", x, y + 0.41 * h, z, h * 0.021, h * 0.93, h * 0.021, angle);
        for (let k = 0; k < 6; k++) {
          const r = (0.21 + rand() * 0.208) * h,
            a = rand() * PI * 2;
          const u = x + sin(a) * h * 0.119,
            v = z + cos(a) * h * 0.119,
            b = y + h * (0.57 + 0.36 * rand());
          add(
            "BIRCH",
            x + sin(a) * h * 0.058,
            b - 0.13 * h,
            z + cos(a) * h * 0.058,
            h * 0.007,
            0.36 * h,
            h * 0.007,
            a,
            -0.38,
          );
          for (const q of [0, PI / 2])
            add("LEAF", u, b, v, r, r * 1.3, r, a + q, 0.24);
        }
        continue;
      }
      add("PINE", x, y + h * 0.505, z, w, h, 1, angle);
      add("PINE", x, y + h * 0.505, z, w, h, 1, angle + PI * 0.5);
      if (abs(x) < 138 && abs(z) < 145)
        add(
          "BARK",
          x,
          y + h * 0.37 - 0.32,
          z,
          h * 0.017,
          h * 0.82,
          h * 0.017,
          angle,
        );
    }
    for (let i = 0; i < 5; i++) {
      const z0 = lanes[i][1];
      for (let j = 0; j < 2100; j++) {
        const z = z0 + rand() * 76 - 38;
        const x = routeX(i, z) + (rand() - 0.5) * 20;
        const d = pathDistance(x, z),
          y = ground(x, z);
        if (d < 0.68 || y < 0.3) continue;
        if (j % 5 === 0) {
          const r = 0.05 + rand() ** 4 * min(0.64, d * 0.23);
          add(
            "ROCK",
            x,
            y - 0.025,
            z,
            r * 1.6,
            r,
            r,
            rand() * PI,
            rand() * 0.55,
          );
        }
        if (d > 1.24 && rand() > 0.52) continue;
        for (let k = 0; k < 5; k++) {
          const a = rand() * PI * 2;
          const h = 0.1 + rand() * 0.38;
          add(
            "GRASS",
            x + rand() * 0.23,
            y + h * 0.35,
            z + rand() * 0.2,
            0.05,
            h,
            0.1,
            a,
            (rand() - 0.5) * 1.4,
          );
        }
      }
    }
    // Dress the verges along the actual route, including its side trails.
    const scatter = random(842);
    for (const line of paths) {
      for (let i = 1; i < line.length; i++) {
        const { x, z } = line[i];
        const dx = x - line[i - 1].x, dz = z - line[i - 1].z;
        const step = hypot(dx, dz);
        if (!step || scatter() > step * 5) continue;
        const side = scatter() > 0.5 ? 1 : -1;
        const offset = (0.79 + scatter() ** 2 * 1.12) * side;
        const u = x - (dz * offset) / step, v = z + (dx * offset) / step;
        const y = ground(u, v);
        if (pathDistance(u, v) < 0.66 || y < 0.3) continue;
        const r = 0.026 + scatter() ** 3 * 0.12;
        add("ROCK", u, y, v, r * 1.36, r * 0.66, r, scatter() * PI);
        if (regions[lane(u)] === 4 || scatter() < 0.36) continue;
        for (let j = 0; j < 9; j++) {
          const h = 0.08 + scatter() * 0.23;
          add("GRASS", u + scatter() * 0.19, y + h * 0.38, v + scatter() * 0.18,
            0.025, h, 0.15, scatter() * PI * 2, scatter() * 1.5 - 0.75);
        }
      }
    }
    // The deck spans a channel cut into the heightfield at an actual merge.
    for (const p of map?.features || []) {
      const { x, z, kind } = p;
      const y = surface(x, z);
      if (kind === "merge") {
        // Align the deck and both rails with the same bend as the walk.
        const trunk = map.lines[0];
        const t = map.progress(p.i);
        const a = trunk.at(t - 0.03),
          b = trunk.at(t + 0.03);
        const turn = Math.atan2(a.x - b.x, a.z - b.z);
        const part = (material, u, height, v, width, h, length) =>
          add(
            material,
            x + u * cos(turn) + v * sin(turn),
            y + height,
            z + v * cos(turn) - u * sin(turn),
            width,
            h,
            length,
            turn,
          );
        for (let k = -8; k <= 8; k++) {
          const u = k * 0.32;
          part("WOOD", 0, 0.16 + 0.19 * cos(u * 0.59), u, 3.8, 0.2, 0.308);
        }
        for (const side of [-1.65, 1.65]) {
          for (let k = -2; k <= 2; k++)
            part("WOOD", side, 0.49, k * 1.2, 0.21, 1.65, 0.22);
          part("WOOD", side, 1.25, 0, 0.22, 0.22, 5.44);
          part("WOOD", side, 0.84, 0, 0.12, 0.13, 5.4);
          part("WOOD", side, -0.045, 0, 0.31, 0.41, 5.6);
          for (let k = -8; k <= 8; k++) {
            const u = k * 0.32;
            part("METAL", side * .83, .262 + .19 * cos(u * .59), u, .055, .012, .055);
          }
          for (const end of [-2.4, 2.4]) {
            part("METAL", side, 1.39, end, 0.29, 0.07, 0.29);
            part("LAMP", side, 1.54, end, 0.085, 0.24, 0.085);
            part("METAL", side, 1.69, end, 0.24, 0.07, 0.24);
            part("METAL", side, 1.75, end, 0.13, 0.06, 0.13);
            for (const edge of [-0.088, 0.088])
              for (const corner of [-0.076, 0.076])
                part("METAL", side + edge, 1.53, end + corner, 0.02, 0.26, 0.02);
          }
        }
      } else if (kind === "fork") {
        // Leave the center of the trail open at branch checkpoints.
        let post,
          clearance = -1;
        for (let i = 0; i < 12; i++) {
          const u = x + 2 * cos((i * PI) / 6),
            v = z + 2 * sin((i * PI) / 6);
          const d = pathDistance(u, v);
          if (d > clearance) {
            post = { u, v };
            clearance = d;
          }
        }
        const { u, v } = post,
          base = surface(u, v);
        const turn = Math.atan2(x - u, z - v);
        add("WOOD", u, base + 0.84, v, 0.15, 2.02, 0.15, turn);
        add("METAL", u, base + 1.87, v, 0.19, 0.055, 0.19, turn);
        // Inlaid double blaze marks the branch without implying a direction.
        for (const off of [1.32, 1.61]) {
          add("WOOD", u, base + off, v, 0.73, 0.265, 0.18, turn);
          add("WHITE", u, base + off, v, 0.092, 0.143, 0.12, turn);
        }
      } else {
        const t = map.progress(p.i);
        const approach = map.lines[0].at(t - 0.025);
        const turn = Math.atan2(approach.x - x, approach.z - z);
        const dx = cos(turn), dz = -sin(turn);
        const u = x + 1.36 * dx, w = z + 1.36 * dz;
        const base = surface(u, w);
        // Low cairns mark ordinary milestones. Save the pennant for a tag
        // or the latest main-line change, clear of the centre of the walk.
        for (let j = 0; j < 4; j++) {
          const r = 0.53 - j * 0.10, y = [0, 0.26, 0.455, 0.61][j];
          add("ROCK", u + 0.048 * sin(j * 5), base + y, w,
            r, r * 0.39, r * 0.82, j * 1.91, 0.07 * cos(j * 4));
        }
        if (!p.tagged && p.i !== map.data.trunk.length - 1) continue;
        add("WOOD", u, base + 1.48, w, 0.087, 2.59, 0.087, turn);
        add("METAL", u, base + 2.8, w, 0.111, 0.068, 0.111, turn);
        for (const y of [0.82, 1.9, 2.65])
          add("WHITE", u, base + y, w, 0.067, 0.079, 0.067, turn);
        add("FLAG", u, base + 2.28, w, 1.22, 0.71, 1, turn);
      }
    }

    // Each feature is anchored beside its route, with clearance for a walker.
    regions.forEach((kind, i) => {
      if (map && i !== 1) return;
      const z = lanes[i][1] - 5;
      const x = routeX(i, z) - 7,
        y = ground(x, z);
      if (kind === 1) {
        const base = max(y, 0);
        add("ROCK", x, base - 0.35, z, 3, 1, 3, 0);
        for (let k = 0; k < 5; k++) {
          const r = 1.21 - k * 0.106;
          add(
            k % 2 ? "RED" : "WHITE",
            x,
            base + k * 1.65 + 1,
            z,
            r,
            1.72,
            r,
            0,
          );
        }
        add("METAL", x, base + 8.6, z, 1.27, 0.32, 1.27, 0);
        add("LAMP", x, base + 9.32, z, 0.69, 1.13, 0.69, 0);
        add("RED", x, base + 10.1, z, 1.04, 0.42, 1.04, 0);
        for (let k = 0; k < 8; k++)
          add(
            "METAL",
            x + 0.73 * cos((k * PI) / 4),
            base + 9.3,
            z + 0.73 * sin((k * PI) / 4),
            0.048,
            1.3,
            0.048,
            0,
          );
      }
      if (kind === 2) {
        for (let k = 0; k < 7; k++) {
          const r = 0.47 - 0.043 * k;
          add(k % 2 ? "RED" : "WHITE", x, y + 1.32 + 2.6 * k, z, r, 2.7, r, 0);
        }
        for (let k = 0; k < 3; k++) {
          add("METAL", x, y + 12 + k * 2.3, z, 1.8, 0.12, 0.15, 0);
          add(
            "WHITE",
            x + (k % 2 ? 1 : -1) * 1.55,
            y + 12 + k * 2.3,
            z,
            0.24,
            1.52,
            0.24,
            0,
          );
        }
        add("LAMP", x, y + 18.45, z, 0.22, 0.45, 0.22, 0);
      }
      if (kind === 4) {
        // Build on the shoulder. The steeper ridge at x has a different height.
        const shoulder = x + 2.4,
          base = ground(shoulder, z);
        for (let k = 0; k < 5; k++) {
          const r = 0.99 - k * 0.16;
          add("ROCK", shoulder, base + k * 0.47, z, r, 0.37, r * 0.84, k * 1.7);
        }
      }
      if (kind === 5) {
        for (let j = -40; j <= 38; j++)
          for (const sign of [-1, 1]) {
            const v = z + j + rand(),
              u = routeX(i, v) + sign * (6 + rand() * 6),
              height = 2 + rand() * 3 + 3 * sin(j * 0.17 + sign);
            add(
              "BASALT",
              u,
              ground(u, v) + height * 0.36,
              v,
              0.7 + rand(),
              height,
              0.98,
              rand() * PI,
              0.07 * sign,
            );
          }
      }
    });
    const blade = new T.BufferGeometry();
    blade.setAttribute(
      "position",
      new T.Float32BufferAttribute(
        [-0.5, -0.5, 0, 0.5, -0.5, 0, 0.2, 0.5, 0.28],
        3,
      ),
    );
    blade.setAttribute(
      "uv",
      new T.Float32BufferAttribute([0, 0, 1, 0, 0.5, 1], 2),
    );
    blade.computeVertexNormals();
    const shapes = {
      WOOD: new T.BoxGeometry(),
      FLAG: pennant(),
      RED: new T.CylinderGeometry(0.92, 1, 1, 12),
      WHITE: new T.CylinderGeometry(0.92, 1, 1, 12),
      LAMP: new T.CylinderGeometry(1, 1, 1, 12),
      METAL: new T.BoxGeometry(),
      BASALT: new T.CylinderGeometry(1, 1, 1, 6),
      LEAF: new T.PlaneGeometry(),
      BIRCH: new T.CylinderGeometry(0.3, 1, 1, 6),
      PINE: new T.PlaneGeometry(),
      BARK: new T.CylinderGeometry(0.41, 1, 1, 6),
      ROCK: fieldstone(),
      GRASS: blade,
    };
    const obj = new T.Object3D();
    for (const [key, items] of bins) {
      const mesh = new T.InstancedMesh(
        shapes[key],
        material(key),
        items.length,
      );
      items.forEach(([x, y, z, a, b, c, turn, slant], i) => {
        obj.position.set(x, y, z);
        obj.rotation.set(0, turn, slant);
        obj.scale.set(a, b, c);
        obj.updateMatrix();
        mesh.setMatrixAt(i, obj.matrix);
      });
      scene.add(mesh);
    }
    return tracks(bins);
  }
  function target(w, h) {
    return new T.WebGLRenderTarget(w, h, {
      depthTexture: new T.DepthTexture(w, h),
      minFilter: T.LinearFilter,
      magFilter: T.LinearFilter,
    });
  }
  class Range {
    constructor(canvas) {
      const renderer = (this.renderer = new T.WebGLRenderer({
        canvas,
        alpha: false,
        antialias: false,
        powerPreference: "high-performance",
      }));
      this.scene = new T.Scene();
      this.camera = new T.PerspectiveCamera(50, 1, 0.13, 670);
      this.color = target(1, 1);
      this.light = target(2048, 2048);
      const sun = V(0.51, 0.49, -0.81).normalize();
      const lightCamera = new T.OrthographicCamera(-141, 141, 92, -92, 1, 490);
      lightCamera.position.copy(sun).multiplyScalar(237);
      lightCamera.lookAt(0, 0, 0);
      lightCamera.updateMatrixWorld();
      const vp = new T.Matrix4().multiplyMatrices(
        lightCamera.projectionMatrix,
        lightCamera.matrixWorldInverse,
      );
      const all = (this.uniforms = {});
      const data = {
        regions,
        sun,
        lightVP: vp,
        sunDepth: null,
        baking: 1,
        detail: 0,
        selectedX: 0,
        previewEnd: -1,
        traceHead: 1.1,
        tracks: null,
        needles: needles(),
        leaves: leaves(),
        eye: this.camera.position,
        inverseVP: new T.Matrix4(),
        image: this.color.texture,
        depthMap: this.color.depthTexture,
        pixel: new T.Vector2(),
      };
      for (const [k, value] of Object.entries(data)) all[k] = { value };
      this.lightCamera = lightCamera;
      this.scene = null;

      this.composite = new T.Scene();
      this.screen = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
      this.composite.add(
        new T.Mesh(
          new T.PlaneGeometry(2, 2),
          new T.ShaderMaterial({
            uniforms: all,
            vertexShader:
              "varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}",
            fragmentShader: postFragment,
            depthWrite: false,
            depthTest: false,
          }),
        ),
      );
    }
    rebuild(ids, plan) {
      const { renderer, uniforms: all, lightCamera } = this;
      regions = ids;
      trace(plan);
      all.tracks.value?.dispose();
      all.regions.value = ids;
      all.baking.value = 1;
      all.sunDepth.value = null;
      const old = this.scene;
      this.scene = new T.Scene();
      all.tracks.value = populate(this.scene, all);
      this.traceRoute = plan ? survey(this.scene, all) : null;
      renderer.setRenderTarget(this.light);
      renderer.render(this.scene, lightCamera);
      renderer.setRenderTarget(null);
      all.sunDepth.value = this.light.depthTexture;
      all.baking.value = 0;
      if (old) this.releaseMeshes(old);
    }
    releaseMeshes(group) {
      group?.traverse((o) => {
        if (!o.isMesh) return;
        o.geometry.dispose();
        o.material.dispose();
        if (o.isInstancedMesh) o.dispose();
      });
    }
    resize(w, h) {
      const res = min(max(devicePixelRatio || 1, 1.28), 1.65, 1650 / max(w, h));
      this.width = Math.round(w * res);
      this.height = Math.round(h * res);
      this.renderer.setSize(this.width, this.height, false);
      this.camera.aspect = w / h;
    }
    render(pose, quality) {
      const { camera, renderer, uniforms: u } = this;
      const w = Math.round(this.width * quality),
        h = Math.round(this.height * quality);
      if (this.color.width !== w || this.color.height !== h)
        this.color.setSize(w, h);
      const { x, y, z, yaw, pitch, fov, slot, detail } = pose;
      camera.position.set(x, y, z);
      camera.rotation.order = "YXZ";
      camera.rotation.set(-pitch, -yaw, 0);
      camera.fov = fov;
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
      u.inverseVP.value.multiplyMatrices(
        camera.matrixWorld,
        camera.projectionMatrixInverse,
      );
      u.detail.value = detail;
      u.selectedX.value = slot;
      u.pixel.value.set(1 / this.width, 1 / this.height);
      renderer.setRenderTarget(this.color);
      renderer.render(this.scene, camera);
      renderer.setRenderTarget(null);
      renderer.render(this.composite, this.screen);
    }
    destroy() {
      this.releaseMeshes(this.scene);
      this.releaseMeshes(this.composite);
      this.uniforms.tracks.value?.dispose();
      this.uniforms.needles.value.dispose();
      this.uniforms.leaves.value.dispose();
      this.light.dispose();
      this.color.dispose();
      this.renderer.dispose();
      this.renderer.forceContextLoss();
    }
  }
  function overlook(x, z, radius, pitch, yaw, slot, y = surface(x, z)) {
    return {
      x: x - radius * cos(pitch) * sin(yaw),
      y: y + radius * sin(pitch),
      z: z + radius * cos(pitch) * cos(yaw),
      pitch,
      yaw,
      fov: 54,
      detail: 0.04,
      slot,
    };
  }
  function destination(level, aspect, tilt, pts, at, preview, selected) {
    const slot = preview?.slot ?? map?.selected ?? 0;
    if (level === "atlas" && preview) {
      // Keep the fork and its destination in the frame, with space above
      // the signs for the level switcher. Sample the bend of a merged loop.
      const line = map.lines[slot];
      const anchors = slot
        ? [
            ...pts,
            ...preview.route.flatMap(({ slot, end }) => [
              map.lines[slot].at(end * 0.5),
              map.lines[slot].at(end),
            ]),
          ]
        : [at];
      const mid = (k) =>
        (min(...anchors.map((p) => p[k])) + max(...anchors.map((p) => p[k]))) /
        2;
      const x = mix(mid("x"), at.x, 0.11),
        z = mix(mid("z"), at.z, 0.11);
      const yaw = slot ? 0.2 * Math.sign(line.point.x) : -0.18;
      const pitch = tilt ? 1.37 : slot ? 0.89 : 0.77;
      let r = max(39, 36 / aspect);
      for (const p of anchors) {
        const dx = p.x - x,
          dz = p.z - z;
        const lateral = abs(dx * cos(yaw) + dz * sin(yaw));
        const depth = abs(dz * cos(yaw) - dx * sin(yaw));
        r = max(
          r,
          depth * cos(pitch) +
            max((2.65 * lateral) / aspect, 3.25 * depth * sin(pitch)),
        );
      }
      return overlook(x, z + 1.3, r, pitch, yaw, slot);
    }
    if (level === "world" || level === "atlas") {
      const world = level === "world",
        r = world ? max(176, 178 / aspect) : max(123, 108 / aspect);
      if (!world && map?.data.trunk.length === 1 && map.lines.length === 1) {
        const point = map.lines[0].at(0);
        return overlook(point.x, point.z, 35, tilt ? 1.36 : 0.71, -0.16, 0);
      }
      const pitch = tilt ? 1.44 : world ? 0.68 : 1.21;
      return {
        x: 0,
        y: 4 + r * sin(pitch),
        z: r * cos(pitch) + 2,
        pitch,
        yaw: 0,
        fov: world ? 54 : 53,
        detail: 0,
        slot,
      };
    }
    if (level === "story" || (!at.path && pts.length !== 2)) {
      const r = max(34, 32 / aspect);
      // Look slightly into the bend while keeping north stable.
      const yaw = -0.2 + 0.37 * (at.bend || 0);
      return overlook(at.x, at.z + r * 0.045, r, tilt ? 1.33 : 0.72, yaw, slot);
    }
    if (pts.length === 2) {
      const a = pts[0],
        b = pts[1],
        r = max(20, hypot(a.x - b.x, a.z - b.z) * 1.32 * max(1, 1 / aspect));
      return {
        x: mix(a.x, b.x, selected ? 0.64 : 0.36),
        y: 5 + r * 0.84,
        z: mix(a.z, b.z, selected ? 0.64 : 0.36) + r * 0.59,
        pitch: tilt ? 1.17 : 0.93,
        yaw: 0,
        fov: 63,
        detail: 0.14,
        slot,
      };
    }
    return walkingPose(at.path, at.distance, aspect, tilt, slot);
  }
  function walkingPose(path, distance, aspect, tilt, slot) {
    // Always face along the branch, including when backing up. The look-ahead
    // shortens at the tip, leaving the lens facing the last stretch of trail.
    const eye = path.at(distance - 4.6);
    const stop = path.at(distance);
    const next = path.at(distance + 3.2);
    const yaw = Math.atan2(
      mix(stop.x, next.x, 0.55) - eye.x,
      eye.z - mix(stop.z, next.z, 0.55),
    );
    const aim = roadHeight(stop.x, stop.z);
    if (tilt)
      return {
        x: stop.x - 9 * sin(yaw),
        y: aim + 11,
        z: stop.z + 9 * cos(yaw),
        yaw,
        pitch: 0.8,
        fov: 63,
        detail: 0.28,
        slot,
      };
    const h = roadHeight(eye.x, eye.z);
    return {
      x: eye.x,
      y: h + 2.1,
      z: eye.z,
      yaw,
      pitch: 0.12 + atan((h - aim) / 4.6) * 0.8,
      fov: aspect < 0.91 ? 76 : 65,
      detail: 1,
      slot,
    };
  }
  // Spread repository beacons over a perspective plane, leaving an inset
  // for the level switcher. Once placed they move with the 3D camera.
  function worldPoints(targets, pose, w, h) {
    const count = targets.length;
    const cam = new T.PerspectiveCamera(pose.fov, w / h, 0.13, 670);
    cam.position.set(pose.x, pose.y, pose.z);
    cam.rotation.x = -pose.pitch;
    cam.updateMatrixWorld();
    const rng = random(709);
    const placed = [];
    const compact = w < 540 || h < 565 || innerWidth <= 880;
    const width = w - 54,
      height = h - 200;
    // Spread projects across the valley by category. Choose the clearest
    // spot near a region so even a large cluster stays individually usable.
    return targets.map(({ region }, j) => {
      const focus = [0.51, 0.11, 0.48, 0.7, 0.29, 0.9][region];
      const showName = !compact && j < 6;
      const rw = showName ? Math.min(142, w * 0.17) : 31;
      const rh = showName ? 35 : 30;
      let best = -Infinity,
        choice = {};
      for (let k = 0; !compact && k < 240; k++) {
        const x = rw * 0.55 + rng() * (width - rw * 1.1),
          y = rng() * height;
        let clearance = Infinity;
        for (const p of placed)
          clearance = min(
            clearance,
            max(
              abs(p.x - x) - (p.rw + rw) * 0.5,
              abs(p.y - y) - (p.rh + rh) * 0.5,
            ),
          );
        const score =
          min(showName ? 48 : 36, clearance) -
          abs(x / width - focus) * 29 +
          0.5 * rng() -
          (j === 0 ? abs(y / height - 0.45) * 18 : 0);
        if (score > best) {
          best = score;
          choice = { x, y, rw, rh };
        }
      }
      if (compact) {
        const cols = Math.max(
          1,
          Math.min(count, Math.ceil(Math.sqrt((count * width) / height))),
        );
        const rows = Math.ceil(count / cols);
        choice.x = (((j % cols) + 0.5) * width) / cols;
        choice.y = ((Math.floor(j / cols) + 0.5) * height) / rows;
      }
      placed.push(choice);
      const u = (27 + choice.x) / w,
        v = (125 + choice.y) / h;
      const ray = V(2 * u - 1, 1 - 2 * v, 0.5)
        .unproject(cam)
        .sub(cam.position)
        .normalize();
      return ray.multiplyScalar((5 - cam.position.y) / ray.y).add(cam.position);
    });
  }

  // Follow the bend under the Route overview's aim.
  function followBends(start, end) {
    if (!start || !end) return null;
    let best = Infinity,
      segment;
    for (const line of paths) {
      let a = 0,
        b = 0,
        da = Infinity,
        db = Infinity;
      for (let i = 0; i < line.length; i++) {
        const p = line[i];
        const d1 = (p.x - start.x) ** 2 + (p.z - start.z) ** 2;
        const d2 = (p.x - end.x) ** 2 + (p.z - end.z) ** 2;
        if (d1 < da) {
          da = d1;
          a = i;
        }
        if (d2 < db) {
          db = d2;
          b = i;
        }
      }
      if (da + db > 1 || da + db >= best || a === b) continue;
      best = da + db;
      segment = { line, a, b };
    }
    if (!segment) return null;
    const { line, a, b } = segment;
    // Apply the curve's deviation from its chord; both endpoints remain
    // exact even for samples between vertices or a camera on the bridge.
    return (t) => {
      const i = mix(a, b, t),
        j = floor(i),
        k = min(j + 1, line.length - 1);
      const offset = (axis) =>
        mix(line[j][axis], line[k][axis], i - j) -
        mix(line[a][axis], line[b][axis], t);
      return { x: offset("x"), z: offset("z") };
    };
  }

  // Keep ancestry visible on machines without WebGL. Sample the very same
  // paths used by the terrain and return the projection for the HTML signs.
  function drawPlan(canvas, plan, preview, w, h) {
    const scale = min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    const ctx = canvas.getContext("2d");
    ctx.scale(scale, scale);
    const lines = plan.lines.map(({ at }) =>
      Array.from({ length: 101 }, (_, i) => at(i / 100)),
    );
    const extent = lines.reduce(
      (largest, line) => max(largest, ...line.map((p) => abs(p.x))), 15,
    );
    const side = min(0.26 * w, w / 2 - min(w * 0.32, 252));
    const project = ({ x, z }) => ({
      x: w / 2 + x * side / extent,
      y: 107 + (z + 40) / 78 * max(1, h - 204),
    });
    ctx.lineCap = ctx.lineJoin = "round";
    const stroke = (slot, end, active) => {
      ctx.beginPath();
      const line = lines[slot];
      for (let j = 0; j <= end * 100; j++) {
        const p = project(line[j]);
        ctx.lineTo(p.x, p.y);
      }
      const tip = project(plan.lines[slot].at(end));
      ctx.lineTo(tip.x, tip.y);
      ctx.lineWidth = active ? 4 : 2.5;
      ctx.strokeStyle = active ? "#ff612c" : "#fff3dd";
      ctx.stroke();
    };
    lines.forEach((_, i) => stroke(i, 1, false));
    if (preview) {
      for (const { slot, end } of preview.route) stroke(slot, end, true);
    } else stroke(0, 1, true);
    return project;
  }

  window.TrailLandscape = class {
    constructor(element) {
      this.el = element;
      this.canvas = element.querySelector("canvas");
      this.reduce = matchMedia("(prefers-reduced-motion: reduce)");
      try {
        this.world = new Range(this.canvas);
      } catch (error) {
        console.warn("3D view unavailable", error);
        element.classList.add("flat-map");
      }
      this.canvas.addEventListener("webglcontextlost", () => {
        if (!this.disposed) {
          cancelAnimationFrame(this.frame);
          this.walk = this.flight = this.drag = null;
          this.world = null;
          element.classList.add("flat-map");
          this.update(true);
        }
      });
      this.ro = new ResizeObserver(() => this.update(true));
      this.ro.observe(element);
      this.tick = this.tick.bind(this);
      // Dragging looks around from the current viewpoint. Releasing the
      // camera returns to the exact selected location, including after a zoom.
      this.canvas.addEventListener("pointerdown", (e) => {
        if (!this.world || this.flight || this.walk || e.button !== 0) return;
        this.canvas.setPointerCapture(e.pointerId);
        this.drag = {
          id: e.pointerId,
          x: e.clientX,
          y: e.clientY,
          pose: this.pose,
        };
      });
      this.canvas.addEventListener("pointermove", (e) => {
        const d = this.drag;
        if (!d || d.id !== e.pointerId) return;
        const dx = (e.clientX - d.x) / this.w,
          dy = (e.clientY - d.y) / this.h;
        this.pose = {
          ...d.pose,
          yaw: d.pose.yaw - Math.atan(dx) * 0.88,
          pitch: d.pose.pitch - Math.atan(dy) * 0.53,
        };
        if (!this.preview)
          this.preview = requestAnimationFrame(() => {
            this.preview = null;
            if (this.drag) this.paint();
          });
      });
      this.canvas.addEventListener("lostpointercapture", () => {
        if (!this.drag) return;
        this.drag = null;
        this.key = null;
        this.update();
      });
      // One wheel gesture crosses one scale. Let OS/browser magnification through.
      let distance = 0,
        last = 0,
        locked = false;
      element.addEventListener(
        "wheel",
        (e) => {
          if (
            e.ctrlKey ||
            e.metaKey ||
            e.target.closest("select") ||
            innerWidth <= 880
          )
            return;
          if (abs(e.deltaY) < abs(e.deltaX)) return;
          e.preventDefault();
          const now = performance.now();
          if (now - last > 220) {
            distance = 0;
            locked = false;
          }
          last = now;
          if (locked) return;
          distance += e.deltaY * (e.deltaMode ? 32 : 1);
          if (abs(distance) > 60) {
            locked = true;
            this.onZoom?.(distance > 0);
          }
        },
        { passive: false },
      );
    }
    show(
      level,
      selected,
      tilt,
      plan,
      points = [],
      at = { x: 0, z: 0 },
      look = null,
    ) {
      const ids = plan ? Array(5).fill(plan.terrain) : [1, 4, 2, 3, 5];
      if (this.plan !== plan) {
        const rebuild =
          this.plan?.lines?.some((l, i) => l.tip !== plan?.lines[i]?.tip) ||
          this.plan?.data !== plan?.data ||
          this.plan?.terrain !== plan?.terrain ||
          this.plan?.key !== plan?.key ||
          this.plan === undefined;
        if (rebuild && this.world) this.world.rebuild(ids, plan);
        else if (plan && this.world) map = plan;
        this.plan = plan;
        this.key = null;
      }
      this.pins = [...this.el.querySelectorAll(".trail-marker")];
      this.level = level;
      this.look = look;
      this.world?.traceRoute?.(look?.route);
      this.el.classList.toggle("following", !!look);
      this.tilt = tilt;
      this.selected = selected;
      this.at = at;
      this.targets = points;
      this.update();
    }
    update(resizing = false) {
      const { level, el, world, pins, targets, at } = this;
      if (!level || !el.clientWidth || !el.clientHeight || this.disposed)
        return;
      if (!world) {
        if (!this.paper) {
          this.paper = document.createElement("canvas");
          this.paper.className = "paper-map";
          this.paper.setAttribute("aria-hidden", "true");
          el.prepend(this.paper);
        }
        this.paper.hidden = level !== "atlas" || !this.plan || !targets.length;
        this.projectPlan = this.paper.hidden ? null : drawPlan(
          this.paper, this.plan, this.look, el.clientWidth, el.clientHeight,
        );
        this.points = targets;
        this.position();
        return;
      }
      const w = el.clientWidth,
        h = el.clientHeight;
      const key = [
        w,
        h,
        level,
        this.tilt,
        at.x,
        at.z,
        at.bend,
        at.distance,
        this.look?.key,
        this.selected,
        pins.length,
        ...targets.flatMap((p) => [p.x, p.z, p.region]),
      ].join("/");
      let goal = destination(
        level,
        w / h,
        this.tilt,
        targets,
        at,
        this.look,
        this.selected,
      );
      this.points =
        level === "world"
          ? worldPoints(targets, goal, w, h)
          : targets.map((p) =>
              V(p.x, (at.path ? roadHeight : surface)(p.x, p.z) + 0.5, p.z),
            );
      if (level === "world" && this.look) {
        // Compute world anchors from the overview, never the moving lens.
        const p = this.points[this.selected];
        const r = (goal.y - 4) / sin(goal.pitch);
        goal = overlook(
          0.76 * p.x,
          0.76 * p.z,
          0.76 * r,
          goal.pitch + 0.04,
          (0.07 * p.x) / r,
          0,
          5,
        );
      }
      if (this.pose) {
        // A turn across north should not send the camera the long way around.
        goal.yaw += 2 * PI * Math.round((this.pose.yaw - goal.yaw) / (2 * PI));
      }
      if (key === this.key) {
        this.position();
        return;
      }
      if (w !== this.w || h !== this.h) {
        world.resize(w, h);
        this.w = w;
        this.h = h;
      }
      this.drag = null;

      const change = this.lastLevel !== level;
      const lastAnchor = this.anchor;
      this.anchor = at;
      const travel = this.pose
        ? hypot(goal.x - this.pose.x, goal.z - this.pose.z)
        : 0;
      const duration = change
        ? level === "fork" || this.lastLevel === "fork"
          ? 1100
          : 920
        : this.lastTilt !== this.tilt
          ? 600
          : min(760, 280 + travel * (level === "world" ? 2 : 7));
      const walking =
        at.path &&
        lastAnchor?.path === at.path &&
        this.lastTilt === this.tilt &&
        lastAnchor.distance !== at.distance;
      this.key = key;
      this.lastLevel = level;
      this.lastTilt = this.tilt;
      cancelAnimationFrame(this.frame);
      if (!this.pose || resizing || this.reduce.matches) {
        this.pose = goal;
        this.walk = null;
        this.flight = null;
        this.paint();
        return;
      }
      if (walking) {
        // Retarget from the distance actually displayed, even in the middle
        // of a descent. The bounded tangent cannot pass the new destination.
        const from = this.walk?.distance ?? lastAnchor.distance;
        const delta = at.distance - from;
        const duration = min(960, 210 + 95 * sqrt(abs(delta)));
        const speed = this.walk?.speed || 0;
        this.walk = {
          start: performance.now(),
          duration,
          from,
          delta,
          distance: from,
          speed,
          tangent:
            Math.sign(delta) *
            min(3 * abs(delta), max(0, Math.sign(delta) * speed * duration)),
        };
        this.frame = requestAnimationFrame(this.tick);
        return;
      }
      this.walk = null;
      // Metadata can arrive during a descent. Retarget from the current pose
      // and keep the original arrival time instead of restarting the animation.
      const left =
        this.flight?.levelChange && !change
          ? this.flight.start + this.flight.duration - performance.now()
          : 0;
      const previous = this.flight;
      this.flight = {
        start: performance.now(),
        from: this.pose,
        goal,
        duration: left > 300 ? left : duration,
        levelChange: change || this.flight?.levelChange,
        initial: previous?.velocity,
        curve:
          !change && !previous && level === "story" && !this.tilt
            ? followBends(lastAnchor, at)
            : null,
      };
      this.frame = requestAnimationFrame(this.tick);
    }
    tick(now) {
      if (this.disposed) return;
      if (this.walk) {
        const w = this.walk;
        const t = clamp((now - w.start) / w.duration);
        w.distance =
          w.from + w.delta * smooth(t) + w.tangent * t * (1 - t) ** 2;
        w.speed =
          ((1 - t) * (6 * w.delta * t + w.tangent * (1 - 3 * t))) / w.duration;
        const pose = walkingPose(
          this.at.path,
          w.distance,
          this.w / this.h,
          this.tilt,
          this.plan.selected,
        );
        if (t >= 1) this.walk = null;
        if (this.flight) this.flight.goal = pose;
        else this.pose = pose;
      }
      if (this.flight) this.advanceFlight(now);
      this.paint();
      if (this.flight || this.walk)
        this.frame = requestAnimationFrame(this.tick);
    }
    advanceFlight(now) {
      const { start, from, goal, duration, curve, initial } = this.flight;
      const t = clamp((now - start) / duration),
        s = smooth(t);
      const p = {};
      for (const k in goal) p[k] = mix(from[k], goal[k], s);
      // Line numbers are discrete. Interpolating them flashes unrelated trails.
      p.slot = goal.slot;
      // Descend directly above the walking corridor. At low altitudes, the
      // camera levels out behind the fork instead of passing through the trees.
      const travel = hypot(goal.x - from.x, goal.z - from.z);
      if ((goal.detail === 1) !== (from.detail === 1)) {
        const low = goal.detail === 1 ? goal : from,
          high = goal.detail === 1 ? from : goal;
        const q = goal.detail === 1 ? s : 1 - s;
        const lateral = 1 - (1 - q) ** 1.65;
        p.x = mix(high.x, low.x, lateral);
        p.z = mix(high.z, low.z, lateral);
        const turn = smooth((q - 0.24) / 0.72);
        p.yaw = mix(high.yaw, low.yaw, turn);
        p.pitch =
          mix(high.pitch, low.pitch, smooth((q - 0.32) / 0.68)) +
          0.29 * sin(q * PI);
        p.detail = mix(high.detail, low.detail, smooth((q - 0.46) / 0.54));
      } else if (curve) {
        const offset = curve(s);
        p.x += offset.x;
        p.z += offset.z;
      } else if (goal.detail !== 1) p.y += sin(s * PI) * min(6, travel * 0.07);
      // Match incoming velocity when another key arrives mid-flight. Limit
      // the tangent so a reversal turns promptly without a long overshoot.
      const dt = max(1, now - (this.flight.last || start));
      const velocity = {};
      for (const k of ["x", "y", "z", "pitch", "yaw", "fov"]) {
        const limit =
          k === "pitch" || k === "yaw"
            ? 0.58
            : k === "fov"
              ? 6
              : min(32, travel * 0.9 + 4);
        if (initial)
          p[k] +=
            max(-limit, min(limit, initial[k] * duration)) * t * (1 - t) ** 2;
        velocity[k] = (p[k] - this.pose[k]) / dt;
      }
      this.flight.velocity = velocity;
      this.flight.last = now;
      p.y = max(p.y, ground(p.x, p.z) + 1.45);
      this.pose = p;
      if (t >= 1) this.flight = null;
    }
    paint() {
      if (!this.world) return;
      const u = this.world.uniforms;
      u.previewEnd.value = this.look?.route ? 1 : -1;
      u.traceHead.value = this.flight
        ? 1.1 *
          smooth((performance.now() - this.flight.start) / this.flight.duration)
        : 1.1;
      this.world.render(this.pose, this.flight || this.walk ? 0.79 : 1);
      this.position();
    }
    position() {
      const { el, world, pins, points } = this;
      const w = el.clientWidth,
        h = el.clientHeight;
      const size =
        this.level === "world"
          ? 10
          : this.level === "atlas"
            ? 22
            : this.level === "fork"
              ? 65
              : 42;
      const used = [];
      // Read every label before writing styles to avoid forcing layout per pin.
      const positions = points.map((pt, j) => {
        const box = pins[j].querySelector(".trail-sign");
        // Keep the pin riding the camera on rapid steps. Projecting the
        // final target immediately makes the label jump ahead on every key.
        if (this.walk) {
          const { x, z } = this.at.path.at(this.walk.distance);
          pt = V(x, roadHeight(x, z) + 0.5, z);
        }
        const v = world && this.pose ? pt.clone().project(world.camera) : null;
        const cols = Math.max(1, Math.ceil(Math.sqrt((pins.length * w) / h)));
        const flat = this.projectPlan?.(pt);
        const x = flat?.x ?? (v ? (v.x + 1) * 0.5 * w : (((j % cols) + 0.5) / cols) * w);
        const y = flat?.y ?? (v
          ? (1 - v.y) * 0.5 * h
          : 104 +
            ((floor(j / cols) + 0.5) * (h - 172)) /
              Math.ceil(pins.length / cols));
        return {
          x,
          y,
          behind: v && v.z > 1,
          bw: box.offsetWidth,
          bh: box.offsetHeight,
        };
      });
      // Reserve two columns for titles above the mobile playback controls.
      const compactRoute = this.level === "story" && innerWidth <= 880;
      const slots = [];
      if (compactRoute) {
        for (const y of [76, (h - 86) / 2, h - 162]) {
          for (const x of [w / 4, w * 0.75]) slots.push({ x, y });
        }
      }
      // Give the selected stop first choice of space as adjacent signs move.
      const order = pins.map((_, j) => j);
      // Keep the center of the landscape open. Read each bank of signs
      // from the top down and make space for neighbors on that bank only.
      const banks = new Map();
      if (this.level === "atlas" && !this.look && (world || this.projectPlan) && pins.length) {
        const chapter = pins[0].classList.contains("chapter");
        const byX = [...order].sort(
          (a, b) => this.targets[a].x - this.targets[b].x,
        );
        const left = new Set(byX.slice(0, Math.ceil(byX.length / 2)));
        for (const side of [-1, 1]) {
          const bank = order
            .filter(
              (j) =>
                (chapter ? (j % 2 ? 1 : -1) : left.has(j) ? -1 : 1) === side,
            )
            .sort((a, b) => positions[a].y - positions[b].y);
          let y = 88;
          for (const j of bank) {
            const p = positions[j],
              gap = Math.min(w * 0.04, 38);
            const top = Math.max(y, p.y - p.bh * 0.5 - (chapter ? 0 : 18));
            const edge = chapter
              ? gap
              : Math.max(
                  12,
                  Math.min(gap, (side === 1 ? w - p.x : p.x) - p.bw - 17),
                );
            banks.set(j, {
              side,
              top,
              left: side === 1 ? w - edge - p.bw : edge,
            });
            y = top + p.bh + 10;
          }
          let limit = h - 77;
          for (const j of bank.reverse()) {
            const b = banks.get(j);
            b.top = Math.max(86, Math.min(b.top, limit - positions[j].bh));
            limit = b.top - 10;
          }
        }
      }
      if (this.level === "story" && pins[this.selected])
        order.unshift(...order.splice(this.selected, 1));
      for (const j of order) {
        const pin = pins[j],
          p = positions[j];
        if (p.behind || p.x < -30 || p.x > w + 30 || p.y < 0 || p.y > h + 20) {
          pin.style.visibility = "hidden";
          pin.style.opacity = 0;
          continue;
        }
        const { bw, bh } = p;
        const outer = this.level === "atlas" && abs(this.targets[j].x) > 28;
        const inner =
          this.level === "atlas" &&
          !outer &&
          j &&
          this.targets[j].kind !== "start";
        const shift = outer
          ? (p.x < w / 2 ? -1 : 1) * bw * 0.46
          : inner
            ? (j % 2 ? -1 : 1) * (bw * 0.5 + 16)
            : 0;
        let left = min(w - bw - 10, max(10, p.x - bw / 2 + shift));
        let top = min(
          h - (this.level === "story" ? 138 : 90) - bh,
          max(this.level === "world" ? 77 : 86, p.y - bh - size),
        );
        if (this.at.path) {
          if (w >= 560) left = max(16, p.x - bw - 48);
          top = max(82, p.y - bh - 32);
        }
        const bank = banks.get(j);
        if (bank) ({ left, top } = bank);
        if (compactRoute) {
          const distance = (slot) => hypot(slot.x - p.x, slot.y + bh - p.y);
          slots.sort((a, b) => distance(a) - distance(b));
          const slot = slots.shift();
          left = slot.x - bw / 2;
          top = slot.y;
        }
        const clash = (l, t) =>
          used.some(
            (b) =>
              l < b.x + b.w + 6 &&
              l + bw + 6 > b.x &&
              t < b.y + b.h + 7 &&
              t + bh + 7 > b.y,
          );
        if (this.level !== "world" && clash(left, top)) {
          for (let k = 1; k <= 10; k++) {
            const a = top + Math.ceil(k / 2) * (k % 2 ? -1 : 1) * (bh + 10);
            if (
              a > 82 &&
              a < h - (this.level === "story" ? 128 : 74) - bh &&
              !clash(left, a)
            ) {
              top = a;
              break;
            }
          }
        }
        if (this.level !== "world" && clash(left, top)) {
          let best = Infinity,
            location = null;
          for (let y = 86; y < h - bh - 75; y += bh + 8)
            for (let x = 8; x < w - bw - 8; x += bw * 0.35) {
              if (!clash(x, y) && hypot(x - left, y - top) < best) {
                best = hypot(x - left, y - top);
                location = { x, y };
              }
            }
          if (location) {
            left = location.x;
            top = location.y;
          }
        }
        used.push({ x: left, y: top, w: bw, h: bh });
        const progress = this.flight
          ? clamp(
              (performance.now() - this.flight.start) / this.flight.duration,
            )
          : 1;
        const fade = this.flight?.levelChange
          ? j === this.selected
            ? smooth(progress * 4)
            : smooth((progress - 0.42) * 2.4)
          : 1;

        pin.style.opacity = fade;
        pin.style.visibility = "visible";
        pin.style.left = left + "px";
        pin.style.top = top + "px";
        const stem = pin.querySelector("i");
        const below = compactRoute && p.y < top + bh / 2;
        const sx = bank
            ? bank.side < 0
              ? bw
              : 0
            : this.at.path && w >= 560
              ? bw - 10
              : bw / 2,
          sy = bank ? bh / 2 : below ? 0 : bh;
        stem.style.top = sy + "px";
        stem.style.left = sx + "px";
        const dx = p.x - left - sx,
          dy = p.y - top - sy;
        stem.style.height = hypot(dx, dy) + "px";
        stem.style.transform = "rotate(" + -Math.atan2(dx, dy) + "rad)";
        // Keep the glyph off the rotated layer to preserve crisp strokes.
        const glyph = stem.nextElementSibling;
        if (glyph) {
          glyph.style.left = Math.round(p.x - left - 12) + "px";
          glyph.style.top = Math.round(p.y - top - 12) + "px";
        }
      }
    }
    destroy() {
      this.disposed = true;
      this.ro.disconnect();
      cancelAnimationFrame(this.preview);
      cancelAnimationFrame(this.frame);
      this.world?.destroy();
    }
  };
})();
