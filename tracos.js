// Desenho das linhas com Cairo. Sem dependência do GNOME Shell: a dock e a prévia da
// janela de ajustes usam o mesmo código.
import Cairo from 'cairo';

export function canais(hex) {
    const m = /^#([0-9a-f]{6})$/i.exec(hex);
    const n = m ? parseInt(m[1], 16) : 0x808080;
    return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

// Lê os ajustes uma vez por mudança, e não a cada desenho.
// paleta: cores automáticas, ou null para usar as escolhidas nos ajustes.
export function lerEstilo(ajustes, escuro, paleta = null) {
    const i = c => ajustes.get_int(c);
    const b = c => ajustes.get_boolean(c);
    const tema = escuro ? 'escuro' : 'claro';
    const cor = n => canais(paleta?.[`${n}-${tema}`] ?? ajustes.get_string(`${n}-${tema}`));
    const cor1 = cor('cor1');
    return {
        contorno: b('contorno'),
        contornoEspessura: i('contorno-espessura'),
        separadores: {
            lancador: b('separador-lancador'),
            abertos: b('separador-abertos'),
            estado: b('separador-estado'),
        },
        separadorEspessura: i('separador-espessura'),
        separadorAltura: i('separador-altura') / 100,
        cor1,
        cor2: b('gradiente') ? cor('cor2') : cor1,
        angulo: i('angulo') * Math.PI / 180,
        opacidade: i('opacidade') / 100,
        translucidez: i('translucidez') / 100,
        sombra: b('sombra') ? i('sombra-tamanho') : 0,
        sombraOpacidade: i('sombra-opacidade') / 100,
        sombraCor: canais(ajustes.get_string('sombra-cor')),
    };
}

// Espaço que a sombra e o esfumado ocupam para fora da linha.
export function folga(estilo, espessura) {
    return Math.ceil(Math.max(estilo.sombra, espessura * estilo.translucidez * 1.5)) + 1;
}

function gradiente(estilo, x, y, w, h, angulo, alfa) {
    const [cx, cy] = [x + w / 2, y + h / 2];
    const [dx, dy] = [Math.cos(angulo), Math.sin(angulo)];
    const meio = (Math.abs(w * dx) + Math.abs(h * dy)) / 2;
    const g = new Cairo.LinearGradient(
        cx - dx * meio, cy - dy * meio, cx + dx * meio, cy + dy * meio);
    g.addColorStopRGBA(0, ...estilo.cor1, alfa);
    g.addColorStopRGBA(1, ...estilo.cor2, alfa);
    return g;
}

// Camadas sobrepostas do traço mais largo ao mais fino formam bordas suaves.
function tracarEmCamadas(cr, camadas, maior, menor, opacidade, pintar) {
    if (opacidade <= 0)
        return;
    const alfa = 1 - Math.pow(1 - Math.min(opacidade, 0.995), 1 / camadas);
    for (let k = 0; k < camadas; k++) {
        const t = camadas === 1 ? 1 : k / (camadas - 1);
        cr.setLineWidth(maior + (menor - maior) * t);
        pintar(alfa);
        cr.strokePreserve();
    }
}

function tracar(cr, estilo, espessura, fonte) {
    if (estilo.sombra > 0) {
        tracarEmCamadas(cr, 8, espessura + 2 * estilo.sombra, espessura,
            estilo.sombraOpacidade, a => cr.setSourceRGBA(...estilo.sombraCor, a));
    }
    const v = estilo.translucidez;
    if (v > 0) {
        tracarEmCamadas(cr, 7, espessura * (1 + 3 * v), Math.max(0.5, espessura * (1 - 0.8 * v)),
            estilo.opacidade * (1 - 0.35 * v), a => cr.setSource(fonte(a)));
    } else {
        cr.setLineWidth(espessura);
        cr.setSource(fonte(estilo.opacidade));
        cr.strokePreserve();
    }
    cr.newPath();
}

// Contorno arredondado de uma superfície w × h, recuado pela folga.
export function desenharContorno(cr, estilo, w, h, raio) {
    const t = estilo.contornoEspessura;
    const x = folga(estilo, t) + t / 2;
    const [lw, lh] = [w - 2 * x, h - 2 * x];
    if (!estilo.contorno || lw <= 0 || lh <= 0)
        return;
    const r = Math.min(Math.max(raio - t / 2, 0), lw / 2, lh / 2);
    cr.newSubPath();
    cr.arc(x + lw - r, x + r, r, -Math.PI / 2, 0);
    cr.arc(x + lw - r, x + lh - r, r, 0, Math.PI / 2);
    cr.arc(x + r, x + lh - r, r, Math.PI / 2, Math.PI);
    cr.arc(x + r, x + r, r, Math.PI, 1.5 * Math.PI);
    cr.closePath();
    tracar(cr, estilo, t, a => gradiente(estilo, x, x, lw, lh, estilo.angulo, a));
}

export function larguraSeparador(estilo) {
    return estilo.separadorEspessura + 2 * Math.max(5, folga(estilo, estilo.separadorEspessura));
}

export function desenharSeparador(cr, estilo, w, h) {
    const lh = h * estilo.separadorAltura;
    const y = (h - lh) / 2;
    cr.moveTo(w / 2, y);
    cr.lineTo(w / 2, y + lh);
    // Na vertical, o gradiente acompanha a linha de cima para baixo.
    tracar(cr, estilo, estilo.separadorEspessura,
        a => gradiente(estilo, w / 2, y, 0, lh, Math.PI / 2, a));
}
