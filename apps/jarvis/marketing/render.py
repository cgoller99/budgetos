"""Render a short, branded, locally narrated video with no paid APIs.
Requires Python 3, Pillow, FFmpeg with flite and FFprobe. Supply a JSON brief.
"""
import argparse, json, math, os, subprocess, tempfile
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont
W,H=720,1280
def run(*args):
    subprocess.run(args,check=True,stdout=subprocess.DEVNULL,stderr=subprocess.PIPE)
def duration(path):
    return float(subprocess.check_output(['ffprobe','-v','error','-show_entries','format=duration','-of','default=nw=1:nk=1',str(path)]))
def render(brief,out):
    if brief['brand']!='Buxme' or not 3<=len(brief['scenes'])<=4: raise ValueError('Unsupported brand/scenes')
    fontdir=Path(os.environ.get('JARVIS_FONT_DIR','/usr/share/fonts/truetype/artifacts/dm-sans'))
    bold=fontdir/'DMSans_700Bold.ttf'; regular=fontdir/'DMSans_400Regular.ttf'
    if not bold.exists(): raise ValueError('Set JARVIS_FONT_DIR to local DM Sans fonts')
    def font(size,heavy=True):return ImageFont.truetype(str(bold if heavy else regular),size)
    def wrapped(d,text,max_width,base=62):
        for size in range(base,27,-2):
            f=font(size); lines=[]; line=''
            for word in text.split():
                nxt=(line+' '+word).strip()
                if d.textlength(nxt,font=f)>max_width and line:lines.append(line);line=word
                else:line=nxt
            if line:lines.append(line)
            if len(lines)<=4:return f,lines
        raise ValueError('Text too long')
    with tempfile.TemporaryDirectory() as temp:
        p=Path(temp); scene_paths=[]
        for i,s in enumerate(brief['scenes']):
            for k,lim in [('headline',90),('detail',90),('speech',200)]:
                if not isinstance(s[k],str) or not 1<=len(s[k])<=lim: raise ValueError('Invalid scene')
            # Narration from a text file prevents filter-expression injection.
            speech=p/f'{i}.txt'; speech.write_text(s['speech'],encoding='utf-8')
            audio=p/f'{i}.wav'
            run('ffmpeg','-v','error','-y','-f','lavfi','-i',f'flite=textfile={speech}:voice=slt','-af','volume=1.3','-ar','44100',str(audio))
            secs=max(4.4,duration(audio)+.45)
            if secs>7.5:raise ValueError('Scene too long')
            im=Image.new('RGB',(W,H));d=ImageDraw.Draw(im)
            for y in range(H):
                glow=math.exp(-((y-510)/530)**2)
                d.line((0,y,W,y),fill=(int(8+8*glow),int(16+22*glow),int(31+43*glow)))
            d.rounded_rectangle((44,66,100,122),radius=17,fill='#4388ff')
            d.text((72,92),'B',font=font(37),fill='white',anchor='mm')
            d.text((118,94),'buxme',font=font(36),fill='white',anchor='lm')
            d.text((48,195),'MONEY MOMENTS',font=font(22),fill='#88adf6')
            f,lines=wrapped(d,s['headline'],624,78)
            y=280
            for l in lines:
                d.text((48,y),l,font=f,fill='#ffffff');y+=f.size+9
            by=max(650,y+55)
            d.rounded_rectangle((48,by,672,by+205),radius=31,fill='#172d50',outline='#315f9c',width=2)
            f2,ll=wrapped(d,s['detail'],548,43)
            yy=by+30
            for l in ll:
                d.text((80,yy),l,font=f2,fill='#9ec4ff');yy+=f2.size+7
            d.text((48,1050),'Search Buxme on the App Store',font=font(28),fill='#f3f7ff')
            for j in range(len(brief['scenes'])):
                d.rounded_rectangle((48+j*158,1122,190+j*158,1131),radius=4,fill='#4388ff' if j<=i else '#283e5e')
            frame=p/f'{i}.png';im.save(frame)
            scene=p/f'{i}.mp4'
            run('ffmpeg','-v','error','-y','-loop','1','-i',str(frame),'-i',str(audio),'-vf',"scale=800:-1,zoompan=z='min(zoom+0.00035,1.04)':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=1:s=720x1280:fps=30,format=yuv420p",'-af','apad','-t',str(round(secs,3)),'-c:v','libx264','-preset','fast','-crf','21','-c:a','aac','-b:a','96k','-threads','2',str(scene))
            scene_paths.append(scene)
        concat=p/'concat.txt';concat.write_text(''.join(f"file '{x.as_posix()}'\n" for x in scene_paths))
        run('ffmpeg','-v','error','-y','-f','concat','-safe','0','-i',str(concat),'-c','copy','-movflags','+faststart',str(out))
        secs=duration(out)
        if not 15<=secs<=25: out.unlink();raise ValueError(f'Duration {secs} outside 15–25s')
        print(json.dumps({'video':str(out),'seconds':round(secs,2),'width':W,'height':H,'paid_api_calls':0}))
if __name__=='__main__':
    a=argparse.ArgumentParser();a.add_argument('brief');a.add_argument('output');args=a.parse_args()
    render(json.loads(Path(args.brief).read_text()),Path(args.output).resolve())

