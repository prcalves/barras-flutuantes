// Extrai de uma imagem as cores das barras e das linhas. Sem dependência do GNOME
// Shell, para poder ser testado fora dele.
import GdkPixbuf from 'gi://GdkPixbuf';

const LARGURA = 96;
const FAIXAS = 36;

const paraLinear = v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
const paraSrgb = v => v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;

// OKLCH: claridade, vivacidade e matiz próximas do que o olho percebe.
export function rgbParaOklch(r, g, b) {
    [r, g, b] = [r, g, b].map(paraLinear);
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    const x = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s;
    const y = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s;
    return [0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
        Math.hypot(x, y), (Math.atan2(y, x) * 180 / Math.PI + 360) % 360];
}

function oklchParaRgb(L, C, H) {
    const [x, y] = [C * Math.cos(H * Math.PI / 180), C * Math.sin(H * Math.PI / 180)];
    const l = (L + 0.3963377774 * x + 0.2158037573 * y) ** 3;
    const m = (L - 0.1055613458 * x - 0.0638541728 * y) ** 3;
    const s = (L - 0.0894841775 * x - 1.2914855480 * y) ** 3;
    return [
        4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
        -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
        -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s];
}

// Perde vivacidade até caber na tela, sem mudar o matiz.
export function hex(L, C, H) {
    let rgb = oklchParaRgb(L, C, H);
    for (; C > 0.001 && rgb.some(v => v < -0.0005 || v > 1.0005); C *= 0.93)
        rgb = oklchParaRgb(L, C, H);
    return `#${rgb.map(v => Math.round(paraSrgb(Math.min(1, Math.max(0, v))) * 255)
        .toString(16).padStart(2, '0')).join('')}`;
}

const distancia = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
const limitar = (v, a, b) => Math.min(b, Math.max(a, v));

function montar(base, a, b) {
    const linha = ([, C, H], L) => hex(L, C < 0.02 ? C : limitar(C, 0.10, 0.19), H);
    return {
        'fundo-escuro': hex(0.23, Math.min(base[1], 0.045), base[2]),
        'texto-escuro': hex(0.97, Math.min(base[1], 0.010), base[2]),
        'fundo-claro': hex(0.95, Math.min(base[1], 0.020), base[2]),
        'texto-claro': hex(0.27, Math.min(base[1], 0.030), base[2]),
        'cor1-escuro': linha(a, limitar(a[0], 0.70, 0.80)),
        'cor2-escuro': linha(b, limitar(b[0], 0.66, 0.84)),
        'cor1-claro': linha(a, limitar(a[0], 0.50, 0.58)),
        'cor2-claro': linha(b, limitar(b[0], 0.44, 0.56)),
    };
}

const deHex = texto => {
    const n = parseInt(texto.slice(1), 16);
    return rgbParaOklch((n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
};

// Para fundos que já informam as próprias cores: base e dois destaques, em hexadecimal.
export function paletaDeCores([base, a, b]) {
    return montar(deHex(base), deHex(a), deHex(b));
}

// ignorar(x, y), com valores de 0 a 1, marca partes que não contam, como as pessoas.
export function paletaDePixels(dados, largura, altura, passo, canais, ignorar = null) {
    const novas = () => Array.from({length: FAIXAS}, () => ({peso: 0, L: 0, C: 0, x: 0, y: 0}));
    const gerais = novas(), vivas = novas();
    const somar = (f, peso, L, C, H) => {
        f.peso += peso;
        f.L += L * peso;
        f.C += C * peso;
        f.x += Math.cos(H * Math.PI / 180) * peso;
        f.y += Math.sin(H * Math.PI / 180) * peso;
    };
    let total = 0;
    for (let j = 0; j < altura; j++) {
        for (let i = 0; i < largura; i++) {
            const p = j * passo + i * canais;
            if (canais === 4 && dados[p + 3] < 128 || ignorar?.(i / largura, j / altura))
                continue;
            total++;
            const [L, C, H] = rgbParaOklch(dados[p] / 255, dados[p + 1] / 255, dados[p + 2] / 255);
            if (C < 0.008)
                continue;
            const n = Math.floor(H / 360 * FAIXAS) % FAIXAS;
            somar(gerais[n], C, L, C, H);
            if (L > 0.3 && C > 0.05)
                somar(vivas[n], C * C * Math.exp(-(((L - 0.68) / 0.28) ** 2)), L, C, H);
        }
    }
    if (!total)
        return null;

    // Junta cada faixa às vizinhas, para um matiz na divisa não ser partido em dois.
    const picos = faixas => faixas.map((_f, n) => {
        const s = {peso: 0, L: 0, C: 0, x: 0, y: 0};
        for (const [d, k] of [[-1, 0.6], [0, 1], [1, 0.6]]) {
            const f = faixas[(n + d + FAIXAS) % FAIXAS];
            Object.keys(s).forEach(c => (s[c] += f[c] * k));
        }
        return s;
    }).filter(s => s.peso > 0).sort((a, b) => b.peso - a.peso).map(s => ({
        peso: s.peso, cor: [s.L / s.peso, s.C / s.peso,
            (Math.atan2(s.y, s.x) * 180 / Math.PI + 360) % 360],
    }));

    const [base] = picos(gerais);
    const destaques = picos(vivas);
    const cinza = [0.75, 0, 0];
    // Imagem quase sem cor: barras neutras e linhas de prata a branco.
    if (!base || base.peso / total < 0.004)
        return montar(cinza, cinza, [0.84, 0, 0]);
    const fundo = [base.cor[0], base.cor[1], base.cor[2]];
    if (!destaques.length || destaques[0].peso / total < 0.0002)
        return montar(fundo, [0.72, 0.10, fundo[2]], [0.84, 0.10, (fundo[2] + 30) % 360]);
    const [primeiro] = destaques;
    const segundo = destaques.find(d =>
        distancia(d.cor[2], primeiro.cor[2]) >= 40 && d.peso > primeiro.peso * 0.06);
    // Uma cor só na imagem: o gradiente vai para um tom vizinho, como do laranja ao âmbar.
    const [L, C, H] = primeiro.cor;
    const outra = segundo?.cor ?? [L + 0.1, C, (H + (H < 100 ? 35 : 330)) % 360];
    return montar(fundo, primeiro.cor, outra);
}

// A leitura acontece fora da linha principal, sem travar a tela.
async function abrir(arquivo, cancelavel) {
    const fluxo = await new Promise((ok, erro) => arquivo.read_async(0, cancelavel, (_a, res) => {
        try {
            ok(arquivo.read_finish(res));
        } catch (e) {
            erro(e);
        }
    }));
    const imagem = await new Promise((ok, erro) =>
        GdkPixbuf.Pixbuf.new_from_stream_at_scale_async(fluxo, LARGURA, LARGURA, true, cancelavel,
            (_o, res) => {
                try {
                    ok(GdkPixbuf.Pixbuf.new_from_stream_finish(res));
                } catch (e) {
                    erro(e);
                } finally {
                    fluxo.close_async(0, null, null);
                }
            }));
    return {
        dados: imagem.read_pixel_bytes().toArray(), largura: imagem.width, altura: imagem.height,
        passo: imagem.rowstride, canais: imagem.n_channels,
    };
}

// recorte: imagem em que o claro marca as pessoas.
export async function paletaDeImagem(arquivo, recorte = null, cancelavel = null) {
    const [i, r] = await Promise.all([
        abrir(arquivo, cancelavel), recorte ? abrir(recorte, cancelavel) : null]);
    const ignorar = r ? (x, y) => r.dados[Math.floor(y * r.altura) * r.passo +
        Math.floor(x * r.largura) * r.canais] > 96 : null;
    const paleta = f => paletaDePixels(i.dados, i.largura, i.altura, i.passo, i.canais, f);
    return paleta(ignorar) ?? paleta(null);
}
