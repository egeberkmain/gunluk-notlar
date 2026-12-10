// Radar simgesini PNG olarak üretir (ek kütüphane gerekmez).
import fs from 'node:fs'; import zlib from 'node:zlib';
function crc32(b){let c,t=[];for(let n=0;n<256;n++){c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;t[n]=c>>>0;}let r=-1;for(const x of b)r=(r>>>8)^t[(r^x)&255];return (r^-1)>>>0;}
function chunk(type,data){const l=Buffer.alloc(4);l.writeUInt32BE(data.length);const td=Buffer.concat([Buffer.from(type),data]);const c=Buffer.alloc(4);c.writeUInt32BE(crc32(td));return Buffer.concat([l,td,c]);}
function png(N){
  const px=Buffer.alloc(N*N*4); const S=4; // 4x4 süper örnekleme
  const bg=[15,18,22], g=[61,220,151], soft=[245,183,72];
  for(let y=0;y<N;y++)for(let x=0;x<N;x++){
    let acc=[0,0,0,0];
    for(let sy=0;sy<S;sy++)for(let sx=0;sx<S;sx++){
      const u=(x+(sx+.5)/S)/N*2-1, v=(y+(sy+.5)/S)/N*2-1;
      // yuvarlatılmış kare zemin
      const rr=.36, ax=Math.max(Math.abs(u)-(1-rr),0), ay=Math.max(Math.abs(v)-(1-rr),0);
      if(Math.hypot(ax,ay)>rr){continue;}
      let c=[...bg], a=1;
      const r=Math.hypot(u,v), ang=Math.atan2(v,u);
      // tarama ışını (kama)
      let d=((-Math.PI/4)-ang); d=((d%(2*Math.PI))+2*Math.PI)%(2*Math.PI);
      if(r<.72 && d<1.1){const k=(1-d/1.1)*.55;c=c.map((q,i)=>q+(g[i]-q)*k);}
      // halkalar
      for(const R of [.24,.48,.72]) if(Math.abs(r-R)<.028){c=[...g];}
      // ışın çizgisi
      const lx=Math.cos(-Math.PI/4), ly=Math.sin(-Math.PI/4); const t=u*lx+v*ly; const dist=Math.abs(u*ly-v*lx);
      if(t>0&&t<.74&&dist<.03)c=[...g];
      // hedef noktaları
      if(Math.hypot(u-.30,v+.08)<.075)c=[...soft];
      if(Math.hypot(u+.36,v-.30)<.06)c=[...g];
      if(r<.05)c=[...g];
      acc[0]+=c[0];acc[1]+=c[1];acc[2]+=c[2];acc[3]+=255*a;
    }
    const n=S*S, o=(y*N+x)*4, al=acc[3]/n;
    px[o]=al?acc[0]/(acc[3]/255):0;px[o+1]=al?acc[1]/(acc[3]/255):0;px[o+2]=al?acc[2]/(acc[3]/255):0;px[o+3]=al;
  }
  const raw=Buffer.alloc((N*4+1)*N);for(let y=0;y<N;y++){raw[y*(N*4+1)]=0;px.copy(raw,y*(N*4+1)+1,y*N*4,(y+1)*N*4);}
  const ih=Buffer.alloc(13);ih.writeUInt32BE(N,0);ih.writeUInt32BE(N,4);ih[8]=8;ih[9]=6;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',ih),chunk('IDAT',zlib.deflateSync(raw,{level:9})),chunk('IEND',Buffer.alloc(0))]);
}
for(const n of [32,192,512]) fs.writeFileSync(new URL(`../docs/icon-${n}.png`,import.meta.url),png(n));
console.log('ikonlar yazıldı');
