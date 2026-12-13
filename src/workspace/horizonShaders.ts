// Orthographic scene in normalized coordinates, with +y up. The palette is
// authored directly in display space so transparent edges blend into the page.
export const shared = /* glsl */ `
  uniform float aspect, night, clockTime, pulse;
  uniform vec2 look;
  vec3 tone(vec3 day, vec3 dusk) { return mix(day, dusk, night); }
  float hash(vec2 p) {
    vec3 a = fract(p.xyx * vec3(.1031,.1030,.0973));
    a += dot(a, a.yzx + 33.33);
    return fract((a.x + a.y) * a.z);
  }
  float bell(float d) { return exp(-d*d); }
  float sweep(float x) { return bell((x - pulse * 1.38 + .19) * 8.); }
  vec2 sun() {
    float rise = 1.-smoothstep(0.,1.55,clockTime);
    return vec2(.598,.595-.124*rise) - look * vec2(.012, .021);
  }
`

export const skyVertex = /* glsl */ `
  varying vec2 p;
  void main() {
    p = uv;
    gl_Position = vec4(uv * 2. - 1., .9, 1.);
  }
`

export const skyFragment = shared + /* glsl */ `
  varying vec2 p;
  void main() {
    vec2 v = (p - sun()) * vec2(aspect, 1.);
    float d = length(v);
    float aa = fwidth(p.y);
    float sunbeam = sweep(sun().x);
    float r = .207 + sunbeam * .013;
    float glow = bell(d * 2.5);
    vec3 sky = tone(vec3(.73,.91,.91),vec3(.10,.22,.39));
    vec3 halo = tone(vec3(1.,.84,.56),vec3(.25,.54,.86));
    vec3 color = mix(sky,halo,glow);
    float alpha = (1.-smoothstep(.48,.99,p.y)) * .33 + glow * .53;
    float ring = 1. - smoothstep(.001,.001+aa,abs(d-r-.056));
    float outer = 1. - smoothstep(.0005,.0005+aa,abs(d-r-.117));
    color = mix(color,tone(vec3(.98,.65,.23),vec3(.62,.90,1.)), .55 * ring + .24 * outer);
    alpha += ring*.22 + outer*.15;
    if (night > .5) {
      vec2 grid = vec2(p.x * aspect, p.y) * 8.;
      vec2 cell = floor(grid);
      float seed = hash(cell);
      vec2 pos = (fract(grid) - .2 - .6*vec2(seed,hash(cell+2.))) / 8.;
      float twinkle = .63 + .36 * sin(seed * 72. + clockTime * 2.);
      float star = (1.-smoothstep(.001,aa+.004,length(pos))) * twinkle * step(.44,seed);
      color += vec3(star);
      alpha += star;
    }
    vec3 disk = mix(tone(vec3(1.,.91,.58), vec3(.60,.86,1.)),
                    tone(vec3(1.,.49,.19), vec3(.98,1.,1.)),smoothstep(-r,r,v.y));
    float cover = 1.-smoothstep(r-aa*.5,r+aa*.5,d);
    color = mix(color,disk+sunbeam*.13,cover);
    alpha = mix(min(alpha,1.),1.,cover);

    // Narrow, wind-sheared strokes cross the sun. The water's glints spread
    // horizontally towards the camera, with independent phase on every row.
    float wisps = bell((v.y+.056)*130.) * bell((v.x+.25-.05*sin(clockTime*.64))*4.)
                 +bell((v.y+.084)*250.) * bell((v.x-.18+.09*sin(clockTime*.51))*5.);
    color = mix(color,vec3(1.),wisps*.72);
    if (p.y < .342) {
      float depth = (.342-p.y)/.342;
      float band = depth*28. + .35*sin(clockTime + depth*5.);
      float seed = hash(vec2(floor(band), 7.));
      float ripple = v.x + (seed-.5)*(.04+depth*.33) + .024*sin(seed*25.+clockTime*1.8);
      float line = 1.-smoothstep(.12,.43,abs(fract(band)-.5));
      float reflection = bell(ripple*6.8) * (.26+line*seed);
      color = mix(tone(vec3(.76,.92,.87),vec3(.10,.32,.41)),
                  tone(vec3(.24,.66,.66),vec3(.036,.10,.24)),depth);
      color += .085 * line * seed;
      color = mix(color,tone(vec3(1.,.78,.36),vec3(.55,.90,1.)),min(1.,reflection));
      color += bell(ripple*13.) * line * (.48 + .38*sunbeam);
      alpha = .97;
    }
    color += (hash(gl_FragCoord.xy)-.5)*.029;
    gl_FragColor = vec4(color,min(1.,alpha));
  }
`

export const ridgeVertex = shared + /* glsl */ `
  uniform float layer;
  varying vec2 terrain;
  varying float shine;
  void main() {
    float x = position.x;
    float depth = position.z;
    float crest = position.y;
    float ledge = 1. - uv.y;
    float phase = clockTime*.64;
    float wave = sin(x*11.-phase+depth*5.) + .5*sin(x*22.+phase*.83+ledge*2.);
    float light = sweep(x - ledge*.11);
    vec3 point = position;
    if (layer > 1.5) {
      // Move the crest and trailing contours as one continuous piece of silk.
      float fold = bell((x - .5 - look.x*.45)*9.);
      crest += .037*wave + .052*fold*look.y + light*.043;
      point.y = crest - ledge*(.56+.067*wave) - .19*ledge*ledge;
      point.x += .019*ledge*sin(x*8.+phase);
    }
    point.xy += look * vec2(.068,.087) * (depth - .31);
    terrain = vec2(x,ledge);
    shine = light;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(point,1.);
  }
`

export const ridgeFragment = shared + /* glsl */ `
  uniform float layer;
  varying vec2 terrain;
  varying float shine;
  void main() {
    // MSAA samples at the edge of a ridge can extrapolate beyond the mesh.
    float x = terrain.x, z = clamp(terrain.y,0.,1.);
    float haze = bell((x-sun().x)*6.);
    vec3 color;
    if (layer < 1.5) {
      vec3 back = tone(vec3(.46,.71,.72),vec3(.19,.37,.56));
      vec3 near = tone(vec3(.21,.57,.56),vec3(.10,.29,.42));
      color = mix(mix(back,near,layer),tone(vec3(.91,.95,.84),vec3(.27,.57,.69)),sqrt(z)*.87);
      color = mix(color,tone(vec3(1.,.88,.65),vec3(.42,.68,.87)),haze*.72);
      color += (hash(gl_FragCoord.xy)-.5)*.05;
    } else {
      vec3 crest = tone(vec3(.16,.64,.55),vec3(.055,.51,.53));
      vec3 base = tone(vec3(.026,.22,.24),vec3(.023,.092,.22));
      color = mix(crest,base,smoothstep(-.17,.63,z));
      color += .14*haze + .045*sin(12.*x+z*3.);
      float bands = z*18.;
      float distanceToLine = abs(fract(bands+.5)-.5);
      float width = max(.001,fwidth(bands));
      float filaments = (1.-smoothstep(.025,.025+width,distanceToLine)) * (1.-smoothstep(.46,1.,width));
      float edge = 1.-smoothstep(.015,.015+width,bands);
      vec3 thread = tone(vec3(.78,1.,.80),vec3(.37,.98,.90));
      thread = mix(thread, vec3(1.,.81,.32), shine);
      color = mix(color,thread,.58*filaments + .21*edge);
      color += shine * vec3(.41,.23,.04) * (1.-z);
      // A few points of light ride individual contours, following the folds.
      float row = floor(bands+.5);
      float seed = hash(vec2(row,19.));
      float along = fract(x*.88 - clockTime*(.045+.06*seed) + seed*9.)-.5;
      float span = length(vec2(along*aspect, distanceToLine*.034));
      float spark = bell(span*43.)*.43 + bell(span*132.);
      spark += bell(along*aspect*32.)*filaments*.55;
      color += tone(vec3(1.,.85,.51),vec3(.55,1.,.92)) * spark * step(.4,seed);
    }
    gl_FragColor = vec4(color,1.);
  }
`
