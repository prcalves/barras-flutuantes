// Prévia ao vivo no pé da janela de ajustes: a faixa de cima e a de baixo da tela, em
// escala, com o papel de parede, as barras e as linhas do jeito que os ajustes pedem.
import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GioUnix from 'gi://GioUnix';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Graphene from 'gi://Graphene';
import Gsk from 'gi://Gsk';
import Gtk from 'gi://Gtk';
import Pango from 'gi://Pango';

import {geometria, raioDaBarra} from './medidas.js';
import {paletaDeImagem} from './paleta.js';
import {Tema, iconeDoLancador, nomesDoApp} from './temas.js';
import {desenharContorno, desenharSeparador, folga, larguraSeparador, lerEstilo} from './tracos.js';

const ALTURA = 164;
const VAO = 6;
const ALCANCE = 2.6;
const LARGURA_IMAGEM = 1920;

const retangulo = (x, y, w, h) => new Graphene.Rect().init(x, y, w, h);
const ponto = (x, y) => new Graphene.Point({x, y});

function cor(texto, alfa = 1) {
    const c = new Gdk.RGBA();
    c.parse(texto);
    c.alpha = alfa;
    return c;
}

function arredondado(area, raio) {
    const r = new Gsk.RoundedRect();
    r.init_from_rect(area, raio);
    return r;
}

// Fora da linha principal, para a janela abrir sem esperar uma imagem grande.
function lerImagem(caminho, cancelavel) {
    return new Promise((ok, erro) => {
        Gio.File.new_for_path(caminho).read_async(GLib.PRIORITY_DEFAULT, cancelavel, (arquivo, res) => {
            try {
                const fluxo = arquivo.read_finish(res);
                GdkPixbuf.Pixbuf.new_from_stream_at_scale_async(fluxo, LARGURA_IMAGEM, -1, true, cancelavel,
                    (_f, res2) => {
                        try {
                            ok(Gdk.Texture.new_for_pixbuf(GdkPixbuf.Pixbuf.new_from_stream_finish(res2)));
                        } catch (e) {
                            erro(e);
                        } finally {
                            fluxo.close_async(GLib.PRIORITY_DEFAULT, null, null);
                        }
                    });
            } catch (e) {
                erro(e);
            }
        });
    });
}

const Telinha = GObject.registerClass(
class BFTelinha extends Gtk.Widget {
    _init(ajustes, pasta, perfis) {
        super._init({height_request: ALTURA, hexpand: true, overflow: Gtk.Overflow.HIDDEN});
        this.update_property([Gtk.AccessibleProperty.LABEL], ['Prévia das barras']);
        this._ajustes = ajustes;
        this._pasta = pasta;
        this._perfis = perfis;
        this._escuro = false;
        this._textura = this._paleta = this._ponteiro = null;
        this._temaIcones = Gtk.IconTheme.get_for_display(this.get_display());

        this._ligacoes = Object.values(ajustes).map(a => [a, a.connect('changed', (_a, chave) => {
            if (a === ajustes.icones && chave === 'tema')
                this._lerIcones();
            this.queue_draw();
        })]);
        this._shell = new Gio.Settings({schema_id: 'org.gnome.shell'});
        this._ligacoes.push([this._shell, this._shell.connect('changed::favorite-apps', () => {
            this._lerIcones();
            this.queue_draw();
        })]);
        this._lerIcones();

        const mouse = new Gtk.EventControllerMotion();
        mouse.connect('motion', (_c, x, y) => {
            this._ponteiro = [x, y];
            this.queue_draw();
        });
        mouse.connect('leave', () => {
            this._ponteiro = null;
            this.queue_draw();
        });
        this.add_controller(mouse);
    }

    encerrar() {
        this._cancelavel?.cancel();
        this._ligacoes.forEach(([objeto, id]) => objeto.disconnect(id));
        this._ligacoes = [];
    }

    definirEscuro(escuro) {
        this._escuro = escuro;
        this.lerFundo();
        this.queue_draw();
    }

    async lerFundo() {
        const {imagem, recorte} = this._perfis.fundo(this._escuro);
        if (imagem === this._imagem)
            return;
        this._imagem = imagem;
        this._cancelavel?.cancel();
        const cancelavel = this._cancelavel = new Gio.Cancellable();
        let textura = null, paleta = null;
        try {
            if (imagem) {
                const arquivo = c => c ? Gio.File.new_for_path(c) : null;
                [textura, paleta] = await Promise.all([lerImagem(imagem, cancelavel),
                    paletaDeImagem(arquivo(imagem), arquivo(recorte), cancelavel)]);
            }
        } catch (e) {
            if (!cancelavel.is_cancelled())
                console.warn(`Barras flutuantes: prévia sem papel de parede: ${e.message}`);
        }
        if (cancelavel.is_cancelled())
            return;
        [this._textura, this._paleta] = [textura, paleta];
        this.queue_draw();
    }

    // Os favoritos e, para mostrar o separador, um aplicativo aberto que não está entre eles.
    _lerIcones() {
        const nome = this._ajustes.icones.get_string('tema');
        this._tema = nome ? new Tema(nome) : null;
        const abrir = id => {
            try {
                return GioUnix.DesktopAppInfo.new(id);
            } catch {
                return null;
            }
        };
        const icone = app => this._tema?.procurar(nomesDoApp(app)) ?? app.get_icon();
        const favoritos = this._shell.get_strv('favorite-apps');
        this._favoritos = favoritos.map(abrir).filter(a => a?.get_icon()).slice(0, 10).map(icone);
        const outro = ['org.gnome.Settings.desktop', 'org.gnome.TextEditor.desktop', 'org.gnome.Calculator.desktop']
            .filter(id => !favoritos.includes(id)).map(abrir).find(a => a?.get_icon());
        this._abertos = outro ? [icone(outro)] : [];
    }

    get _monitor() {
        const {width, height} = this.get_display().get_monitors().get_item(0).get_geometry();
        return {x: 0, y: 0, width, height};
    }

    _cor(ajustes, chave, parte) {
        const {geral} = this._ajustes;
        const automatica = geral.get_boolean('cores-automaticas') &&
            geral.get_boolean(`cores-automaticas-${parte}`);
        return (automatica && this._paleta?.[chave]) || ajustes.get_string(chave);
    }

    vfunc_snapshot(s) {
        const [W, H] = [this.get_width(), this.get_height()];
        const m = this._monitor;
        const {topo, dock} = this._ajustes;
        const espaco = a => a.get_int('altura') + a.get_int('margem') + 14;
        const [et, ed] = [espaco(topo), espaco(dock) + 12];
        // Cabe na largura; com barras muito altas, encolhe para caber também na altura.
        const escala = Math.min(W / m.width, (H - VAO) / (et + ed));
        const largura = m.width * escala;
        const alturaTopo = et * escala + Math.max(0, H - VAO - (et + ed) * escala) * et / (et + ed);
        const faixas = [
            {id: 'topo', y: 0, h: alturaTopo, origem: 0},
            {id: 'dock', y: alturaTopo + VAO, h: H - VAO - alturaTopo,
                origem: m.height * escala - (H - VAO - alturaTopo)},
        ];
        const x = (W - largura) / 2;
        for (const f of faixas) {
            s.save();
            s.push_rounded_clip(arredondado(retangulo(x, f.y, largura, f.h), 10));
            s.translate(ponto(x, f.y - f.origem));
            s.scale(escala, escala);
            this._fundo(s, m);
            const ponteiro = this._ponteiro
                ? [(this._ponteiro[0] - x) / escala, (this._ponteiro[1] - f.y + f.origem) / escala] : null;
            this._barra(s, m, f.id, ponteiro);
            s.pop();
            s.restore();
        }
    }

    // Preenche a tela sem distorcer, como o GNOME faz.
    _fundo(s, m) {
        const t = this._textura;
        if (!t) {
            s.append_color(cor(this._escuro ? '#30343f' : '#a9b4c6'), retangulo(0, 0, m.width, m.height));
            return;
        }
        const k = Math.max(m.width / t.get_width(), m.height / t.get_height());
        const [w, h] = [t.get_width() * k, t.get_height() * k];
        s.append_scaled_texture(t, Gsk.ScalingFilter.TRILINEAR,
            retangulo((m.width - w) / 2, (m.height - h) / 2, w, h));
    }

    _barra(s, m, id, ponteiro) {
        const {geral, linhas, icones} = this._ajustes;
        const ajustes = this._ajustes[id];
        const tema = this._escuro ? 'escuro' : 'claro';
        const estado = {
            texto: cor(this._cor(ajustes, `texto-${tema}`, 'barras')),
            altura: ajustes.get_int('altura'),
            estilo: null,
        };
        const aqui = chave => geral.get_string(chave) === id;
        const areas = aqui('areas') ? [this._areas(estado)] : [];
        const relogio = aqui('relogio') ? [this._relogio(estado)] : [];
        const sistema = aqui('sistema') ? [this._sistema(estado)] : [];
        const soma = itens => itens.reduce((t, i) => t + i.largura, 0);

        let esquerda, centro = [], direita;
        if (id === 'topo') {
            [esquerda, centro, direita] = [areas, relogio, sistema];
        } else {
            const automaticas = geral.get_boolean('cores-automaticas') &&
                geral.get_boolean('cores-automaticas-linhas');
            estado.estilo = lerEstilo(linhas, this._escuro, automaticas ? this._paleta : null);
            direita = [...areas, ...sistema, ...relogio];
            if (direita.length)
                direita.unshift(...this._separador(estado, 'estado'));
            const lancador = this._lancador(estado, icones);
            const fixos = [lancador, ...this._separador(estado, 'lancador')];
            const abertos = this._abertos.length ? this._separador(estado, 'abertos') : [];
            const quantos = this._favoritos.length + this._abertos.length;
            // A mesma conta da extensão: os ícones encolhem quando não cabem.
            const limite = ajustes.get_boolean('largura-automatica') ? Infinity
                : m.width * ajustes.get_int('largura') / 100;
            const livre = Math.min(limite, m.width - 2 * ajustes.get_int('margem')) -
                soma(fixos) - soma(abertos) - soma(direita) - 8;
            const tamanho = Math.max(12, Math.min(Math.max(16, estado.altura - 20),
                Math.floor(livre / Math.max(1, quantos)) - 10));
            const app = (gicon, i) => this._aplicativo(estado, gicon, tamanho, i === 0);
            esquerda = [...fixos, ...this._favoritos.map(app), ...abertos,
                ...this._abertos.map(g => app(g, 1))];
        }

        const natural = () => id === 'topo'
            ? soma(centro) + 2 * Math.max(soma(esquerda), soma(direita)) + (centro.length ? 24 : 0)
            : soma(esquerda) + soma(direita) + 8;
        const g = geometria(id, ajustes, m, natural);
        const raio = raioDaBarra(ajustes);
        const area = retangulo(g.x, g.y, g.width, g.height);

        s.push_rounded_clip(arredondado(area, raio));
        const desfoque = ajustes.get_int('desfoque');
        if (desfoque > 0) {
            s.push_blur(desfoque);
            this._fundo(s, m);
            s.pop();
        }
        s.append_color(cor(this._cor(ajustes, `fundo-${tema}`, 'barras'), ajustes.get_int('opacidade') / 100), area);
        s.pop();

        if (estado.estilo?.contorno) {
            const f = folga(estado.estilo, estado.estilo.contornoEspessura);
            const [w, h] = [g.width + 2 * f, g.height + 2 * f];
            s.save();
            s.translate(ponto(g.x - f, g.y - f));
            const cr = s.append_cairo(retangulo(0, 0, w, h));
            desenharContorno(cr, estado.estilo, w, h, raio);
            cr.$dispose();
            s.restore();
        }

        const dispor = (itens, inicio) => {
            let x = inicio;
            return itens.map(item => {
                const lugar = {item, x};
                x += item.largura;
                return lugar;
            });
        };
        const borda = id === 'dock' ? 4 : 0;
        const lugares = [
            ...dispor(esquerda, g.x + borda),
            ...dispor(centro, g.x + (g.width - soma(centro)) / 2),
            ...dispor(direita, g.x + g.width - borda - soma(direita)),
        ];
        const sobre = ponteiro && id === 'dock' && ponteiro[0] >= g.x && ponteiro[0] <= g.x + g.width &&
            ponteiro[1] >= g.y && ponteiro[1] <= g.y + g.height;
        const escalas = sobre ? this._crescer(lugares, ponteiro[0]) : null;
        lugares.forEach(({item, x}, i) => {
            s.save();
            s.translate(ponto(x + (escalas?.[i].desvio ?? 0), g.y));
            item.desenhar(s, escalas?.[i].escala ?? 1);
            s.restore();
        });
    }

    // O ícone sob o ponteiro cresce e empurra os vizinhos, como na dock.
    _crescer(lugares, x) {
        const {animacoes} = this._ajustes;
        const parados = lugares.map(() => ({escala: 1, desvio: 0}));
        if (!animacoes.get_boolean('crescer'))
            return parados;
        const fator = animacoes.get_int('crescer-tamanho') / 100;
        const onda = animacoes.get_boolean('crescer-vizinhos');
        const passo = lugares.find(l => l.item.app)?.item.largura ?? 0;
        if (!passo)
            return parados;
        const extras = lugares.map(({item, x: inicio}) => {
            if (!item.cresce)
                return 0;
            const d = Math.abs(inicio + item.largura / 2 - x);
            const u = d / (ALCANCE * passo);
            const peso = onda ? u < 1 ? Math.cos(u * Math.PI / 2) ** 2 : 0
                : d <= item.largura / 2 ? 1 : 0;
            return (fator - 1) * peso;
        });
        const folgas = extras.map((e, i) => e * (lugares[i].item.cresce ?? 0) * 0.8);
        let meio = lugares.findIndex(({item, x: inicio}) => x < inicio + item.largura);
        if (meio < 0)
            meio = lugares.length - 1;
        return parados.map((_p, i) => {
            let desvio = 0;
            for (let k = Math.min(i, meio); k < Math.max(i, meio); k++)
                desvio += (folgas[k] + folgas[k + 1]) / 2;
            return {escala: 1 + extras[i], desvio: i < meio ? -desvio : desvio};
        });
    }

    // --- Itens das barras: {largura, desenhar(s, escala)}, a partir do canto da barra

    _icone(s, gicon, tamanho, tinta) {
        const dados = this._temaIcones.lookup_by_gicon(gicon, Math.ceil(tamanho),
            Math.max(2, this.get_scale_factor()), Gtk.TextDirection.NONE, 0);
        // Só os ícones simbólicos seguem a cor do texto.
        if (!tinta || !/-symbolic(\.svg)?$/.test(gicon.to_string() ?? '')) {
            dados.snapshot(s, tamanho, tamanho);
            return;
        }
        s.push_mask(Gsk.MaskMode.ALPHA);
        dados.snapshot(s, tamanho, tamanho);
        s.pop();
        s.append_color(tinta, retangulo(0, 0, tamanho, tamanho));
        s.pop();
    }

    // Desenha um ícone apoiado na base, para crescer para cima.
    _apoiado(s, gicon, tamanho, largura, altura, escala, tinta) {
        const final = tamanho * escala;
        s.save();
        s.translate(ponto((largura - final) / 2, (altura + tamanho) / 2 - final));
        this._icone(s, gicon, final, tinta);
        s.restore();
    }

    _texto(s, texto, tinta, altura) {
        const layout = this.create_pango_layout(texto);
        const fonte = Pango.FontDescription.from_string('Ubuntu Sans, Cantarell, sans-serif Bold');
        fonte.set_absolute_size(14.5 * Pango.SCALE);
        layout.set_font_description(fonte);
        const [w, h] = layout.get_pixel_size();
        if (s) {
            s.save();
            s.translate(ponto(12, (altura - h) / 2));
            s.append_layout(layout, tinta);
            s.restore();
        }
        return w + 24;
    }

    _relogio({texto, altura}) {
        const agora = GLib.DateTime.new_now_local().format('%a %-d %b  %H:%M');
        return {largura: this._texto(null, agora, texto, altura),
            desenhar: s => this._texto(s, agora, texto, altura)};
    }

    _areas({texto, altura}) {
        return {
            largura: 56,
            desenhar: s => {
                for (const [x, w] of [[12, 22], [40, 7]]) {
                    const area = retangulo(x, (altura - 7) / 2, w, 7);
                    s.push_rounded_clip(arredondado(area, 3.5));
                    s.append_color(texto, area);
                    s.pop();
                }
            },
        };
    }

    _sistema({texto, altura}) {
        const nomes = ['network-wireless-signal-excellent-symbolic', 'audio-volume-high-symbolic',
            'battery-level-80-symbolic'];
        return {
            largura: 24 + nomes.length * 22,
            desenhar: s => nomes.forEach((name, i) => {
                s.save();
                s.translate(ponto(14 + i * 22, (altura - 16) / 2));
                this._icone(s, new Gio.ThemedIcon({name}), 16, texto);
                s.restore();
            }),
        };
    }

    _separador({estilo, altura}, papel) {
        if (!estilo.separadores[papel])
            return [];
        const largura = larguraSeparador(estilo);
        return [{
            largura,
            desenhar: s => {
                const cr = s.append_cairo(retangulo(0, 0, largura, altura));
                desenharSeparador(cr, estilo, largura, altura);
                cr.$dispose();
            },
        }];
    }

    _lancador({texto, altura}, icones) {
        const tamanho = Math.max(12, Math.round(altura * icones.get_int('lancador-tamanho') / 100));
        const tinta = icones.get_boolean('lancador-cor-propria') ? cor(icones.get_string('lancador-cor')) : texto;
        const gicon = iconeDoLancador(icones, this._pasta, this._tema);
        const largura = tamanho + 24;
        return {largura, cresce: tamanho, desenhar: (s, escala) =>
            this._apoiado(s, gicon, tamanho, largura, altura, escala, tinta)};
    }

    _aplicativo({texto, altura}, gicon, tamanho, focado) {
        const {icones} = this._ajustes;
        const largura = tamanho + 10;
        const desenhar = (s, escala) => {
            const estilo = icones.get_string('estilo');
            if (estilo !== 'original')
                s.push_color_matrix(...this._matriz(estilo === 'cor' ? icones.get_string('estilo-cor') : '#ffffff'));
            this._apoiado(s, gicon, tamanho, largura, altura, escala, null);
            if (estilo !== 'original')
                s.pop();
            if (focado) {
                const area = retangulo((largura - 14) / 2, altura - 6, 14, 4);
                s.push_rounded_clip(arredondado(area, 2));
                s.append_color(texto, area);
                s.pop();
            }
        };
        return {largura, app: true, cresce: tamanho, desenhar};
    }

    // Tons de cinza multiplicados pela cor, como os efeitos usados na dock.
    _matriz(hex) {
        const {red, green, blue} = cor(hex);
        const linha = peso => [red * peso, green * peso, blue * peso, 0];
        const matriz = new Graphene.Matrix().init_from_float(
            [...linha(0.299), ...linha(0.587), ...linha(0.114), 0, 0, 0, 1]);
        return [matriz, new Graphene.Vec4().init(0, 0, 0, 0)];
    }
});

// Põe a prévia no pé da janela, à vista em todas as páginas.
export function juntarPrevia(janela, ajustes, pasta, perfis) {
    const telinha = new Telinha(ajustes, pasta, perfis);
    const sistema = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
    const temas = new Adw.ToggleGroup({valign: Gtk.Align.CENTER, css_classes: ['round']});
    temas.add(new Adw.Toggle({name: 'claro', icon_name: 'weather-clear-symbolic', tooltip: 'Ver no tema claro'}));
    temas.add(new Adw.Toggle({name: 'escuro', icon_name: 'weather-clear-night-symbolic', tooltip: 'Ver no tema escuro'}));
    temas.connect('notify::active-name', () => telinha.definirEscuro(temas.active_name === 'escuro'));
    // Começa no tema em uso e o acompanha; os botões só mudam a prévia.
    const seguir = () => {
        const modo = ajustes.geral.get_string('tema');
        const escuro = modo === 'sistema'
            ? sistema.get_string('color-scheme') === 'prefer-dark' : modo === 'escuro';
        temas.active_name = escuro ? 'escuro' : 'claro';
        telinha.definirEscuro(escuro);
    };
    seguir();
    const ligacoes = [[sistema, sistema.connect('changed::color-scheme', seguir)],
        [ajustes.geral, ajustes.geral.connect('changed::tema', seguir)]];

    const titulo = new Gtk.Label({label: 'Prévia', xalign: 0, hexpand: true, css_classes: ['heading']});
    const cabeca = new Gtk.Box({spacing: 12});
    cabeca.append(titulo);
    cabeca.append(temas);
    const caixa = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 8,
        margin_top: 8, margin_bottom: 12, margin_start: 12, margin_end: 12});
    caixa.append(cabeca);
    caixa.append(telinha);

    const conteudo = janela.content;
    janela.content = null;
    conteudo.vexpand = true;
    const tudo = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL});
    tudo.append(conteudo);
    tudo.append(new Gtk.Separator());
    tudo.append(caixa);
    janela.content = tudo;

    janela.connect('notify::is-active', () => janela.is_active && telinha.lerFundo());
    janela.connect('close-request', () => {
        ligacoes.forEach(([objeto, id]) => objeto.disconnect(id));
        telinha.encerrar();
        return false;
    });
}
