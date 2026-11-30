# Generates the pinout diagram (8-pin display) in English or German.
# Usage: python3 tools/make_pinout.py docs/pinout.svg          (English)
#        python3 tools/make_pinout.py docs/pinout.de.svg de    (German)
# PNG:   rsvg-convert -z 2 docs/pinout.svg -o docs/pinout.png
import sys
LANG=sys.argv[2] if len(sys.argv)>2 else 'en'
DE={
 'Same wire color means same connection':'Gleiche Kabelfarbe = gleiche Verbindung',
 'Left: the 8-pin display with the pin order of its board. Right: the ESP32-C3 SuperMini from above':'Links: das 8-Pin-Display mit der Pin-Reihenfolge seiner Platine. Rechts: der ESP32-C3 SuperMini von oben',
 'Display GC9A01 (8-pin)':'Display GC9A01 (8 Pins)',
 '1.28″ round':'1,28″ rund',
 '240 × 240 pixels':'240 × 240 Pixel',
 'Connect by label, not by position:':'Nach Beschriftung verbinden, nicht nach Position:',
 'the 7-pin module has a different order':'das 7-Pin-Modul hat eine andere Reihenfolge',
 'Antenna':'Antenne',
 'not connected':'nicht verbunden',
 'reserved':'reserviert',
 'free':'frei',
 'CircleCast pinout: 8-pin GC9A01 display and ESP32-C3 SuperMini':'CircleCast-Pinout: 8-Pin-Display GC9A01 und ESP32-C3 SuperMini',
}
def tr(s): return DE.get(s,s) if LANG=='de' else s
C=dict(red='#e5484d',green='#2f9e44',yellow='#f2b705',orange='#f07c2a',purple='#6e48c9',black='#1f2328',blue='#3b74e8',pink='#d6409f')
INK='#1f2328';QUIET='#656d76';EDGE='#9a978f';TINT='#f1efea'
o=[]
def t(x,y,s,size=13,w=400,fill=INK,a='start'):
    s=tr(s); o.append(f'<text x="{x}" y="{y}" font-size="{size}" font-weight="{w}" fill="{fill}" text-anchor="{a}">{s}</text>')
def pin(x,y,c): o.append(f'<circle cx="{x}" cy="{y}" r="7" fill="{c}" fill-opacity="0.35" stroke="{c}" stroke-width="2"/>')
def hole(x,y): o.append(f'<circle cx="{x}" cy="{y}" r="6" fill="none" stroke="{EDGE}" stroke-width="1.25"/>')
def wire(x1,x2,y,c): o.append(f'<line x1="{x1}" x2="{x2}" y1="{y}" y2="{y}" stroke="{c}" stroke-width="3" stroke-linecap="round"/>')
W,H=760,560
Y=lambda i:200+32*i
o.append(f'<rect x="0" y="0" width="{W}" height="{H}" rx="12" fill="#ffffff"/>')
t(24,32,'Same wire color means same connection',15,600)
t(24,52,'Left: the 8-pin display with the pin order of its board. Right: the ESP32-C3 SuperMini from above',11.5,fill=QUIET)
t(140,124,'Display GC9A01 (8-pin)',13,600,a='middle')
o.append(f'<circle cx="118" cy="312" r="92" fill="{TINT}" stroke="{EDGE}" stroke-width="1.25"/>')
t(118,308,'1.28″ round',11.5,fill=QUIET,a='middle'); t(118,326,'240 × 240 pixels',11.5,fill=QUIET,a='middle')
o.append(f'<rect x="214" y="180" width="40" height="264" rx="6" fill="none" stroke="{EDGE}" stroke-width="1.25"/>')
disp=[('GND','green','G'),('VCC','red','3.3'),('SCL','yellow','GPIO 4'),('SDA','orange','GPIO 6'),('RES','blue','GPIO 3'),('DC','black','GPIO 10'),('CS','purple','GPIO 7'),('BLK','pink','GPIO 5')]
for i,(n,c,g) in enumerate(disp):
    y=Y(i); pin(234,y,C[c]); t(264,y+4,n,13,600); wire(302,334,y,C[c]); t(342,y+4,g)
t(234,466,'Connect by label, not by position:',11.5,fill=QUIET,a='middle')
t(234,482,'the 7-pin module has a different order',11.5,fill=QUIET,a='middle')
t(550,124,'ESP32-C3 SuperMini',13,600,a='middle')
o.append(f'<rect x="470" y="152" width="160" height="308" rx="8" fill="none" stroke="{EDGE}" stroke-width="1.25"/>')
o.append(f'<rect x="520" y="140" width="60" height="24" rx="4" fill="{TINT}" stroke="{EDGE}" stroke-width="1.25"/>')
t(550,156,'USB-C',11.5,a='middle'); t(550,448,'Antenna',11.5,fill=QUIET,a='middle')
left=[('GPIO 5','pink','BLK'),('GPIO 6','orange','SDA'),('GPIO 7','purple','CS'),('GPIO 8',None,'LED'),('GPIO 9',None,'BOOT'),('GPIO 10','black','DC'),('GPIO 20',None,'RX'),('GPIO 21',None,'TX')]
right=[('5V',None,'not connected'),('G','green','GND'),('3.3','red','VCC'),('GPIO 4','yellow','SCL'),('GPIO 3','blue','RES'),('GPIO 2',None,'reserved'),('GPIO 1',None,'free'),('GPIO 0',None,'free')]
for i,(n,c,lab) in enumerate(left):
    y=Y(i); t(482,y+4,n,12,600)
    if c: pin(470,y,C[c]); wire(442,462,y,C[c]); t(436,y+4,lab,a='end')
    else: hole(470,y); t(440,y+4,lab,11.5,fill=QUIET,a='end')
for i,(n,c,lab) in enumerate(right):
    y=Y(i); t(618,y+4,n,12,600,a='end')
    if c: pin(630,y,C[c]); wire(638,658,y,C[c]); t(666,y+4,lab)
    else: hole(630,y); t(660,y+4,lab,11.5,fill=QUIET)
leg=[('red','VCC'),('green','GND'),('yellow','SCL'),('orange','SDA'),('blue','RES'),('black','DC'),('purple','CS'),('pink','BLK')]
x=24
for c,n in leg:
    label=n
    wire(x,x+16,532,C[c]); t(x+24,536,label,11.5)
    x+=24+len(label)*8+40
svg=f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}" font-family="-apple-system, Segoe UI, Helvetica, Arial, sans-serif" role="img" aria-label="{tr('CircleCast pinout: 8-pin GC9A01 display and ESP32-C3 SuperMini')}">\n'+'\n'.join(o)+'\n</svg>\n'
open(sys.argv[1],'w').write(svg)
