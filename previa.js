// Prévia das janelas abertas ao parar o ponteiro sobre um aplicativo da dock.
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const ESPERA_FECHAR = 250;
const PROPORCAO = 0.62;
const MARGEM = 8;

export function janelasDoApp(app) {
    return app.get_windows().filter(j => !j.skip_taskbar);
}

export class PreviaJanelas {
    // area(): retângulo da dock, já com o espaço dos ícones ampliados.
    constructor(area) {
        this._area = area;
        this.ligada = false;
        this._caixa = null;
        this._icone = null;
        this._abrirId = this._fecharId = this._refazerId = 0;
        Main.overview.connectObject('showing', () => this.fechar(), this);
    }

    definir(ligada, tamanho, espera) {
        this.ligada = ligada;
        this._tamanho = tamanho;
        this._espera = espera;
        if (!ligada)
            this.fechar();
    }

    get aberta() {
        return this._caixa !== null;
    }

    serve(app) {
        return this.ligada && !Main.overview.visible && janelasDoApp(app).length > 0;
    }

    entrar(icone) {
        this._cancelar('_fecharId');
        this._cancelar('_abrirId');
        if (this._icone === icone)
            return;
        // Com uma prévia já aberta, a troca para outro aplicativo é imediata.
        this._abrirId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, this.aberta ? 60 : this._espera, () => {
            this._abrirId = 0;
            this._abrir(icone);
            return GLib.SOURCE_REMOVE;
        });
    }

    sair() {
        this._cancelar('_abrirId');
        if (!this.aberta || this._fecharId)
            return;
        this._fecharId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ESPERA_FECHAR, () => {
            this._fecharId = 0;
            if (!this._caixa?.hover)
                this.fechar();
            return GLib.SOURCE_REMOVE;
        });
    }

    _cancelar(id) {
        if (this[id])
            GLib.source_remove(this[id]);
        this[id] = 0;
    }

    _abrir(icone) {
        const primeira = !this.aberta;
        this._limpar();
        if (!icone.get_stage() || !icone.hover || !this.serve(icone.app))
            return;

        this._icone = icone;
        icone.connectObject('destroy', () => this.fechar(), this);
        this._caixa = new St.BoxLayout({
            style_class: 'bf-previa', reactive: true, track_hover: true,
        });
        this._caixa.connect('notify::hover', () => {
            if (this._caixa?.hover)
                this._cancelar('_fecharId');
            else
                this.sair();
        });
        Main.layoutManager.addChrome(this._caixa);
        this._preencher();
        if (primeira) {
            this._caixa.opacity = 0;
            this._caixa.translation_y = 10;
            this._caixa.ease({
                opacity: 255, translation_y: 0, duration: 150,
                mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            });
        }
    }

    _preencher() {
        const m = Main.layoutManager.primaryMonitor;
        const janelas = janelasDoApp(this._icone.app);
        if (!janelas.length || !m) {
            this.fechar();
            return;
        }
        // Com muitas janelas, as miniaturas encolhem até caber na tela.
        const cabe = Math.floor((m.width - 60) / janelas.length) - 24;
        const largura = Math.max(60, Math.min(this._tamanho, cabe));
        this._janelas = janelas;
        this._caixa.destroy_all_children();
        for (const janela of janelas) {
            this._caixa.add_child(this._criarItem(janela, largura));
            janela.connectObject('unmanaged', () => this._agendarRefazer(), this);
        }
        this._posicionar(m);
    }

    // A lista do aplicativo só é atualizada depois do sinal da janela.
    _agendarRefazer() {
        if (this._refazerId)
            return;
        this._refazerId = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            this._refazerId = 0;
            this._soltarJanelas();
            if (this._caixa)
                this._preencher();
            return GLib.SOURCE_REMOVE;
        });
    }

    _criarItem(janela, largura) {
        const altura = Math.round(largura * PROPORCAO);
        const titulo = new St.Label({
            text: janela.get_title() ?? '', style_class: 'bf-previa-titulo',
            width: Math.max(20, largura - 28), x_align: Clutter.ActorAlign.START,
        });
        titulo.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        janela.connectObject('notify::title', () => (titulo.text = janela.get_title() ?? ''), titulo);

        const conteudo = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL, style_class: 'bf-previa-conteudo',
        });
        conteudo.add_child(titulo);
        conteudo.add_child(this._miniatura(janela, largura, altura));

        const botao = new St.Button({
            style_class: 'bf-previa-janela', child: conteudo, can_focus: true,
            accessible_name: janela.get_title() ?? '',
        });
        botao.connect('clicked', () => {
            this.fechar();
            Main.activateWindow(janela);
        });
        const fechar = new St.Button({
            style_class: 'bf-previa-fechar', accessible_name: 'Fechar janela',
            child: new St.Icon({icon_name: 'window-close-symbolic', icon_size: 14}),
            x_expand: true, y_expand: true,
            x_align: Clutter.ActorAlign.END, y_align: Clutter.ActorAlign.START,
        });
        fechar.connect('clicked', () => janela.delete(global.get_current_time()));

        const item = new St.Widget({layout_manager: new Clutter.BinLayout()});
        item.add_child(botao);
        item.add_child(fechar);
        return item;
    }

    _miniatura(janela, largura, altura) {
        const moldura = new St.Widget({width: largura, height: altura});
        const fonte = janela.get_compositor_private();
        const quadro = janela.get_frame_rect();
        if (!fonte || quadro.width <= 0 || quadro.height <= 0)
            return moldura;
        // Mostra só a janela, sem a sombra que faz parte do desenho dela.
        const total = janela.get_buffer_rect();
        const escala = Math.min(1, largura / quadro.width, altura / quadro.height);
        const [w, h] = [Math.round(quadro.width * escala), Math.round(quadro.height * escala)];
        const recorte = new Clutter.Actor({
            clip_to_allocation: true, width: w, height: h,
            x: Math.round((largura - w) / 2), y: Math.round((altura - h) / 2),
        });
        recorte.add_child(new Clutter.Clone({
            source: fonte,
            x: (total.x - quadro.x) * escala, y: (total.y - quadro.y) * escala,
            width: total.width * escala, height: total.height * escala,
        }));
        moldura.add_child(recorte);
        return moldura;
    }

    _posicionar(m) {
        const [, w] = this._caixa.get_preferred_width(-1);
        const [, h] = this._caixa.get_preferred_height(w);
        const [x] = this._icone.get_transformed_position();
        const centro = x + this._icone.get_transformed_size()[0] / 2;
        this._caixa.set_position(
            Math.round(Math.max(m.x + MARGEM, Math.min(centro - w / 2, m.x + m.width - w - MARGEM))),
            Math.round(this._area().y - h - MARGEM));
    }

    _soltarJanelas() {
        this._janelas?.forEach(j => j.disconnectObject(this));
        this._janelas = null;
    }

    _limpar() {
        this._cancelar('_refazerId');
        this._soltarJanelas();
        this._icone?.disconnectObject(this);
        this._icone = null;
        const caixa = this._caixa;
        this._caixa = null;
        if (caixa) {
            Main.layoutManager.removeChrome(caixa);
            caixa.destroy();
        }
    }

    fechar() {
        this._cancelar('_abrirId');
        this._cancelar('_fecharId');
        this._limpar();
    }

    destroy() {
        this.fechar();
        Main.overview.disconnectObject(this);
    }
}
