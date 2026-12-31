import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import Mtk from 'gi://Mtk';
import Shell from 'gi://Shell';
import St from 'gi://St';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import {ExtensionState} from 'resource:///org/gnome/shell/misc/extensionUtils.js';
import * as AppFavorites from 'resource:///org/gnome/shell/ui/appFavorites.js';
import * as Background from 'resource:///org/gnome/shell/ui/background.js';
import * as Dash from 'resource:///org/gnome/shell/ui/dash.js';
import * as DND from 'resource:///org/gnome/shell/ui/dnd.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {Ampliacao, CaixaIcone} from './ampliar.js';
import {CoresAutomaticas} from './cores.js';
import {Esconder} from './esconder.js';
import {FonteDeIcones} from './icones.js';
import {Separador, criarContorno} from './linhas.js';
import {geometria, raioDaBarra} from './medidas.js';
import {MenuVisual} from './menu.js';
import {Perfis} from './perfis.js';
import {PreviaJanelas} from './previa.js';
import {lerEstilo} from './tracos.js';

const ESPERA_DICA = 300;
const ESPERA_APPS = 150;

// Extensões que controlam as mesmas barras. São desligadas enquanto esta estiver
// ativa e religadas quando ela é desativada.
const CONFLITANTES = ['ubuntu-dock@ubuntu.com', 'transparent-top-bar@ftpix.com'];

function rgba(hex, alfa) {
    const m = /^#([0-9a-f]{6})$/i.exec(hex) ?? [null, '808080'];
    const n = parseInt(m[1], 16);
    return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${alfa.toFixed(3)})`;
}

function removerChrome(ator) {
    ator.clear_constraints();
    Main.layoutManager.removeChrome(ator);
    ator.destroy();
}

// Faz um ator acompanhar a barra quando ela desliza para fora da tela.
function acompanhar(barra, ator) {
    return ['translation-y', 'opacity'].map(p =>
        barra.bind_property(p, ator, p, GObject.BindingFlags.SYNC_CREATE));
}

// Define posição e tamanho da barra dentro do monitor principal.
const Posicionador = GObject.registerClass(
class BFPosicionador extends Clutter.Constraint {
    _init(calcular) {
        super._init();
        this._calcular = calcular;
    }

    vfunc_update_allocation(_ator, caixa) {
        const r = this._calcular();
        if (!r)
            return;
        caixa.set_origin(r.x, r.y);
        caixa.set_size(r.width, r.height);
    }
});

const IconeApp = GObject.registerClass(
class BFIconeApp extends Dash.DashIcon {
    _init(app, fonte) {
        // _createIcon() pode ser chamada durante a criação da classe mãe.
        this._fonte = fonte;
        super._init(app);
    }

    _createIcon(tamanho) {
        return this._fonte.criar(this.app, tamanho);
    }

    activate(botao) {
        const janelas = this.app.get_windows().filter(j => !j.skip_taskbar);
        const evento = Clutter.get_current_event();
        const ctrl = evento && (evento.get_state() & Clutter.ModifierType.CONTROL_MASK);
        const focado = janelas.some(j => j.has_focus());

        if (!focado || ctrl || botao === Clutter.BUTTON_MIDDLE || Main.overview.visible) {
            super.activate(botao);
            return;
        }

        if (janelas.length === 1) {
            this.informarGeometria();
            janelas[0].minimize();
        } else {
            // get_windows() vem da mais recente para a mais antiga.
            Main.activateWindow(janelas.at(-1));
        }
    }

    informarGeometria() {
        if (!this.get_stage())
            return;
        const [x, y] = this.get_transformed_position();
        const [width, height] = this.get_transformed_size();
        if (![x, y, width, height].every(Number.isFinite))
            return;
        const r = new Mtk.Rectangle({
            x: Math.round(x), y: Math.round(y),
            width: Math.round(width), height: Math.round(height),
        });
        this.app.get_windows().forEach(j => j.set_icon_geometry(r));
    }
});

const Aplicativos = GObject.registerClass(
class BFAplicativos extends St.BoxLayout {
    _init(fonte, previa) {
        super._init({style_class: 'bf-apps', x_expand: false, y_expand: true});
        this._delegate = this;
        this._fonte = fonte;
        this._previa = previa;
        // Espaço extra acima da dock ocupado pelos ícones ampliados.
        this.sobra = 0;
        this.separador = new Separador('abertos');
        this.add_child(this.separador);
        this._itens = new Map();
        this._tamanho = 32;
        this._dicaId = 0;

        this._sistema = Shell.AppSystem.get_default();
        this._sistema.connectObject(
            'app-state-changed', () => this._agendarAtualizacao(),
            'installed-changed', () => this._agendarAtualizacao(), this);
        AppFavorites.getAppFavorites().connectObject(
            'changed', () => this.atualizar(), this);
        Shell.WindowTracker.get_default().connectObject(
            'notify::focus-app', () => this._atualizarFoco(),
            'tracked-windows-changed', () => this._agendarAtualizacao(), this);
        this._atualizacaoId = this._soltarId = 0;
        this.connect('destroy', () => {
            this._cancelarDica();
            if (this._soltarId)
                GLib.source_remove(this._soltarId);
            this._soltarId = 0;
            if (this._atualizacaoId)
                GLib.source_remove(this._atualizacaoId);
            this._atualizacaoId = 0;
        });
        this.atualizar();
    }

    // Na ordem em que aparecem, para o efeito de crescer.
    get itens() {
        return this.get_children().map(ator => ({
            ator, app: ator.child?.app, caixa: ator.child?.icon?.icon ?? null,
        }));
    }

    get menuAberto() {
        return [...this._itens.values()].some(i => i.child?._menu?.isOpen);
    }

    get quantidade() {
        return this._itens.size;
    }

    atualizarIcones(recriar) {
        for (const item of this._itens.values()) {
            if (recriar)
                item.child.icon.update();
            this._fonte.aplicarEstilo(item.child.icon);
        }
    }

    definirLinhas(estilo) {
        this._estiloLinhas = estilo;
        this._mostrarSeparador();
    }

    _mostrarSeparador() {
        if (this._estiloLinhas)
            this.separador.definir(this._estiloLinhas, this._temAbertos && this._temFavoritos);
    }

    definirTamanho(tamanho) {
        if (this._tamanho === tamanho)
            return;
        this._tamanho = tamanho;
        for (const item of this._itens.values())
            item.child.icon.setIconSize(tamanho);
    }

    // Junta mudanças seguidas e dá tempo de a janela informar que não quer aparecer
    // na dock, como faz a dos ícones da área de trabalho.
    _agendarAtualizacao() {
        if (this._atualizacaoId)
            return;
        this._atualizacaoId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ESPERA_APPS, () => {
            this._atualizacaoId = 0;
            this.atualizar();
            return GLib.SOURCE_REMOVE;
        });
    }

    atualizar() {
        const favoritos = AppFavorites.getAppFavorites().getFavorites();
        const apps = [...favoritos];
        for (const app of this._sistema.get_running()) {
            const temJanela = app.get_windows().some(j =>
                !j.skip_taskbar && j.get_window_type() !== Meta.WindowType.DESKTOP);
            if (temJanela && !apps.includes(app))
                apps.push(app);
        }

        for (const [app, item] of this._itens) {
            if (!apps.includes(app)) {
                this._itens.delete(app);
                item.destroy();
            }
        }
        this._temFavoritos = favoritos.length > 0;
        this._temAbertos = apps.length > favoritos.length;
        // O separador fica logo depois do último favorito.
        const posicao = i => i < favoritos.length ? i : i + 1;
        apps.forEach((app, n) => {
            const i = posicao(n);
            let item = this._itens.get(app);
            if (!item) {
                item = this._criarItem(app);
                this._itens.set(app, item);
                this.insert_child_at_index(item, i);
                item.show(false);
            } else if (this.get_child_at_index(i) !== item) {
                this.set_child_at_index(item, i);
            }
        });
        if (this.get_child_at_index(favoritos.length) !== this.separador)
            this.set_child_at_index(this.separador, favoritos.length);
        this._mostrarSeparador();
        this._atualizarFoco();
    }

    _criarItem(app) {
        const icone = new IconeApp(app, this._fonte);
        this._fonte.aplicarEstilo(icone.icon);
        icone.icon.setIconSize(this._tamanho);
        const item = new Dash.DashItemContainer();
        item.setChild(icone);
        item.setLabelText(app.get_name());
        icone.connect('notify::hover', () => this._aoPassar(item, icone));
        icone.connect('menu-state-changed', (_i, aberto) => {
            if (aberto) {
                this._cancelarDica();
                item.hideLabel();
                this._previa.fechar();
            }
        });
        icone.connect('clicked', () => this._previa.fechar());
        return item;
    }

    _aoPassar(item, icone) {
        this._cancelarDica();
        if (!icone.shouldShowTooltip()) {
            item.hideLabel();
            this._previa.sair();
            return;
        }
        if (this._previa.serve(icone.app)) {
            this._previa.entrar(icone);
            return;
        }
        this._previa.sair();
        this._dicaId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ESPERA_DICA, () => {
            this._dicaId = 0;
            item.showLabel();
            if (item.label)
                item.label.y -= this.sobra;
            return GLib.SOURCE_REMOVE;
        });
    }

    _cancelarDica() {
        if (this._dicaId)
            GLib.source_remove(this._dicaId);
        this._dicaId = 0;
    }

    _atualizarFoco() {
        const focado = Shell.WindowTracker.get_default().focus_app;
        for (const [app, item] of this._itens) {
            if (app === focado)
                item.child.add_style_class_name('bf-focado');
            else
                item.child.remove_style_class_name('bf-focado');
            item.child.informarGeometria();
        }
    }

    // Arrastar um ícone reordena os favoritos ou fixa um aplicativo aberto.
    handleDragOver(origem) {
        return origem.app instanceof Shell.App && !origem.app.is_window_backed()
            ? DND.DragMotionResult.MOVE_DROP : DND.DragMotionResult.NO_DROP;
    }

    acceptDrop(origem, _ator, x) {
        const app = origem.app;
        if (!(app instanceof Shell.App) || app.is_window_backed())
            return false;
        const favs = AppFavorites.getAppFavorites();
        const id = app.get_id();
        const lista = favs.getFavorites().filter(a => a !== app);
        let pos = 0;
        for (const a of lista) {
            const caixa = this._itens.get(a)?.allocation;
            if (caixa && x > (caixa.x1 + caixa.x2) / 2)
                pos++;
        }
        // Espera o fim do arraste, pois a mudança recria a ordem dos ícones.
        if (this._soltarId)
            GLib.source_remove(this._soltarId);
        this._soltarId = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            this._soltarId = 0;
            if (favs.isFavorite(id))
                favs.moveFavoriteToPos(id, pos);
            else
                favs.addFavoriteAtPos(id, pos);
            return GLib.SOURCE_REMOVE;
        });
        return true;
    }
});

// Papel de parede desfocado, recortado com os mesmos cantos da barra.
class Desfoque {
    constructor(barra) {
        this._barra = barra;
        this.ator = new St.Widget({
            name: 'bfDesfoque',
            layout_manager: new Clutter.BinLayout(),
            reactive: false,
        });
        this._interno = new Clutter.Actor({
            clip_to_allocation: true, x_expand: true, y_expand: true,
        });
        this._fundo = new Clutter.Actor();
        this._interno.add_child(this._fundo);
        this.ator.add_child(this._interno);

        this._efeito = new Shell.BlurEffect({mode: Shell.BlurMode.ACTOR, brightness: 1});
        this._interno.add_effect(this._efeito);

        const trecho = Cogl.Snippet.new(Cogl.SnippetHook.FRAGMENT,
            'uniform vec2 bf_tamanho;\nuniform float bf_raio;', `
            vec2 bf_p = abs((cogl_tex_coord_in[0].xy - 0.5) * bf_tamanho)
                        - bf_tamanho * 0.5 + bf_raio;
            float bf_d = length(max(bf_p, 0.0)) + min(max(bf_p.x, bf_p.y), 0.0) - bf_raio;
            cogl_color_out *= clamp(0.5 - bf_d, 0.0, 1.0);`);
        this._mascara = Clutter.ShaderEffect.new_with_snippet(trecho);
        this.ator.add_effect(this._mascara);

        this.ator.add_constraint(new Clutter.BindConstraint({
            source: barra.ator, coordinate: Clutter.BindCoordinate.ALL,
        }));
        this._ligacoes = acompanhar(barra.ator, this.ator);
        this._alocacaoId = this.ator.connect('notify::allocation', () => this._alinhar());

        Main.layoutManager.addChrome(this.ator, {
            trackFullscreen: true,
        });
        Main.layoutManager.uiGroup.set_child_below_sibling(this.ator, barra.base);
        this.recriarFundo();
    }

    recriarFundo() {
        this._gerente?.destroy();
        this._gerente = null;
        const m = Main.layoutManager.primaryMonitor;
        if (!m)
            return;
        this._fundo.set_size(m.width, m.height);
        this._gerente = new Background.BackgroundManager({
            container: this._fundo,
            monitorIndex: Main.layoutManager.primaryIndex,
            controlPosition: false,
        });
    }

    definir(intensidade, raio) {
        this._efeito.radius = intensidade;
        this._raio = raio;
        this._alinhar();
    }

    _alinhar() {
        if (!this.ator.get_stage())
            return;
        const m = Main.layoutManager.primaryMonitor;
        const caixa = this.ator.allocation;
        const [w, h] = caixa.get_size();
        if (!m || w <= 0 || h <= 0)
            return;
        this._fundo.translation_x = m.x - caixa.x1;
        this._fundo.translation_y = m.y - caixa.y1;
        this._mascara.set_uniform_float('bf_tamanho', 2, [w, h]);
        this._mascara.set_uniform_float('bf_raio', 1, [Math.min(this._raio ?? 0, h / 2)]);
        this.ator.queue_redraw();
    }

    destroy() {
        this.ator.disconnect(this._alocacaoId);
        this._ligacoes.forEach(l => l.unbind());
        this._gerente?.destroy();
        this._gerente = null;
        removerChrome(this.ator);
    }
}

class Barra {
    // base: ator que desenha o fundo; o desfoque fica atrás dele.
    constructor(id, ator, ajustes, larguraNatural, base = ator) {
        this.id = id;
        this.ator = ator;
        this.base = base;
        this.ajustes = ajustes;
        this._larguraNatural = larguraNatural;
        this._posicionador = new Posicionador(() => this._geometria());
        ator.add_constraint(this._posicionador);

        // Faixa invisível que impede janelas maximizadas de cobrir a barra.
        this._reserva = new St.Widget({name: `bfReserva-${id}`, reactive: false, opacity: 0});
        // Tamanho e posição fixos: com uma restrição de layout, o GNOME podia medir a
        // faixa como vazia no meio de um redesenho e devolver o espaço às janelas.
        this._atualizarReserva();
        Main.layoutManager.addChrome(this._reserva, {affectsStruts: true});
        Main.layoutManager.uiGroup.set_child_below_sibling(this._reserva, ator);
        this.aplicar();
    }

    get altura() {
        return this.ajustes.get_int('altura');
    }

    get raio() {
        return raioDaBarra(this.ajustes);
    }

    get larguraMaxima() {
        const m = Main.layoutManager.primaryMonitor;
        return m ? m.width - 2 * this.ajustes.get_int('margem') : 0;
    }

    get espaco() {
        const margem = this.ajustes.get_int('margem');
        return this.altura + margem + Math.min(margem, 6);
    }

    get reserva() {
        return this.ajustes.get_boolean('reservar-espaco') &&
            this.ajustes.get_string('esconder') === 'nunca';
    }

    // Onde a barra fica quando está à mostra.
    get area() {
        return this._geometria();
    }

    deslizar(esconder, duracao) {
        const fora = this.altura + this.ajustes.get_int('margem') + 16;
        this.ator.remove_transition('translation-y');
        if (!esconder)
            this.ator.opacity = 255;
        this.ator.ease({
            translation_y: esconder ? (this.id === 'topo' ? -fora : fora) : 0,
            duration: duracao,
            mode: esconder ? Clutter.AnimationMode.EASE_IN_QUAD : Clutter.AnimationMode.EASE_OUT_QUAD,
            onComplete: () => {
                // Evita que ela apareça em outro monitor acima ou abaixo deste.
                if (esconder)
                    this.ator.opacity = 0;
            },
        });
    }

    _geometria() {
        const m = Main.layoutManager.primaryMonitor;
        return m ? geometria(this.id, this.ajustes, m, this._larguraNatural) : null;
    }

    _atualizarReserva() {
        const m = Main.layoutManager.primaryMonitor;
        if (!m)
            return;
        const altura = this.espaco;
        this._reserva.set_position(m.x, this.id === 'topo' ? m.y : m.y + m.height - altura);
        this._reserva.set_size(m.width, altura);
    }

    aplicar() {
        const lm = Main.layoutManager;
        const dados = lm._trackedActors[lm._findActor(this._reserva)];
        const reservar = this.reserva;
        if (dados.affectsStruts !== reservar) {
            dados.affectsStruts = reservar;
            lm._queueUpdateRegions();
        }
        this._atualizarReserva();

        const intensidade = this.ajustes.get_int('desfoque');
        if (intensidade > 0) {
            this._desfoque ??= new Desfoque(this);
            this._desfoque.definir(intensidade, this.raio);
        } else {
            this._desfoque?.destroy();
            this._desfoque = null;
        }
        this.ator.queue_relayout();
    }

    monitoresMudaram() {
        this._desfoque?.recriarFundo();
        this.aplicar();
    }

    // recuo: espessura do contorno, para ele não cobrir o indicador de app aberto.
    // paleta: cores automáticas, ou null para usar as escolhidas nos ajustes.
    css(escuro, recuo = 0, paleta = null) {
        const s = `#panel.bf-${this.id}`;
        const cor = c => paleta?.[c] ?? this.ajustes.get_string(c);
        const fundo = cor(escuro ? 'fundo-escuro' : 'fundo-claro');
        const texto = cor(escuro ? 'texto-escuro' : 'texto-claro');
        const alfa = this.ajustes.get_int('opacidade') / 100;
        const t = a => rgba(texto, a);
        const brilho = a => `box-shadow: inset 0 0 0 100px ${t(a)};`;
        const dois = sufixo => `${s} ${sufixo}, ${s}:overview ${sufixo}`;
        const pintura = `background-color: ${rgba(fundo, alfa)}; border-radius: ${this.raio}px;`;
        // Na dock, o fundo é um ator separado, atrás do contorno e dos ícones.
        const dock = this.id === 'dock';
        const extras = dock ? `
.bf-fundo { ${pintura} }
${s}.bf-crescer .overview-tile, ${s}.bf-crescer .overview-tile:hover, ${s}.bf-crescer .overview-tile:active { background-color: transparent; }
${s}.bf-crescer .bf-menu:hover, ${s}.bf-crescer .bf-menu:active { box-shadow: none; }
.bf-previa { background-color: ${rgba(fundo, Math.max(alfa, 0.92))}; color: ${t(1)}; border: 1px solid ${t(0.15)}; border-radius: ${Math.max(12, this.raio)}px; padding: 6px; spacing: 4px; }
.bf-previa-janela { border-radius: 10px; padding: 8px; color: ${t(1)}; }
.bf-previa-janela:hover, .bf-previa-janela:focus { background-color: ${t(0.12)}; }
.bf-previa-janela:active { background-color: ${t(0.2)}; }
.bf-previa-conteudo { spacing: 8px; }
.bf-previa-titulo { font-size: 10pt; color: ${t(1)}; }
.bf-previa-fechar { margin: 5px; padding: 4px; border-radius: 99px; color: ${t(1)}; }
.bf-previa-fechar:hover { background-color: ${t(0.25)}; }
` : '';
        return `
${s}, ${s}:overview {
  ${dock ? 'background-color: transparent;' : pintura}
  height: ${this.altura}px;
  color: ${t(1)};
  box-shadow: none;
  transition-duration: 0ms; }
${dois('.panel-button')} { color: ${t(1)}; }
${dois('.panel-button:hover')} { ${brilho(0.12)} }
${dois('.panel-button:active')}, ${dois('.panel-button:checked')} { ${brilho(0.2)} }
/* O tema Yaru fixa a cor destes ícones com !important. */
${dois('.panel-button .system-status-icon')}, ${dois('.panel-button StIcon')}, ${dois('.panel-button StLabel')} { color: ${t(1)} !important; }
${dois('.panel-button.clock-display')} { color: ${t(1)}; }
${dois('.panel-button.clock-display:hover')}, ${dois('.panel-button.clock-display:active')}, ${dois('.panel-button.clock-display:checked')} { box-shadow: none; }
${dois('.panel-button.clock-display:hover .clock')} { ${brilho(0.12)} }
${dois('.panel-button.clock-display:active .clock')}, ${dois('.panel-button.clock-display:checked .clock')} { ${brilho(0.2)} }
${dois('.panel-button#panelActivities .workspace-dot')} { background-color: ${t(1)}; }
${s} .bf-apps { spacing: 2px; padding: 0 4px; }
${s} .overview-tile { background-color: transparent; border-radius: 12px; padding: 4px; }
${s} .overview-tile:hover, ${s} .overview-tile:focus { background-color: ${t(0.12)}; }
${s} .overview-tile .overview-icon, ${s} .overview-tile:hover .overview-icon { background-color: transparent; }
${s} .overview-tile:active { background-color: ${t(0.2)}; }
${s} .app-grid-running-dot { width: 5px; height: 4px; border-radius: 2px; margin: 0; offset-y: ${recuo ? 1 - recuo : 2}px; background-color: ${t(0.7)}; }
${s} .bf-focado .app-grid-running-dot { width: 14px; background-color: ${t(1)}; }
${s} .bf-menu { padding: 0 10px; margin: 0 2px; }
${extras}`;
    }

    destroy() {
        this._desfoque?.destroy();
        this._desfoque = null;
        this.ator.remove_constraint(this._posicionador);
        removerChrome(this._reserva);
    }
}

export default class BarrasFlutuantes extends Extension {
    enable() {
        this._ajustes = this.getSettings();
        const id = this.metadata['settings-schema'];
        this._ajustesTopo = this.getSettings(`${id}.topo`);
        this._ajustesDock = this.getSettings(`${id}.dock`);
        this._ajustesLinhas = this.getSettings(`${id}.linhas`);
        this._ajustesIcones = this.getSettings(`${id}.icones`);
        this._ajustesAnimacoes = this.getSettings(`${id}.animacoes`);
        this._fonte = new FonteDeIcones(this._ajustesIcones, this.path);
        this._fonte.atualizar();
        this._interface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        this._originais = [];
        this._cores = null;

        const lm = Main.layoutManager;
        const painel = Main.panel;

        // Barra do topo: o próprio painel do GNOME, com outra posição e estilo.
        painel.add_style_class_name('bf-topo');
        this._dadosPainel = lm._trackedActors[lm._findActor(lm.panelBox)];
        this._dadosPainel.affectsStruts = false;
        this._topo = new Barra('topo', lm.panelBox, this._ajustesTopo, () => {
            const [e, c, d] = [painel._leftBox, painel._centerBox, painel._rightBox]
                .map(b => b.get_preferred_width(-1)[1]);
            return c + 2 * Math.max(e, d) + (c > 0 ? 24 : 0);
        });

        this._criarDock();

        this._esconder = new Esconder([this._topo, this._dock], barra => this._emUso(barra));

        for (const a of [this._ajustes, this._ajustesTopo, this._ajustesDock,
            this._ajustesLinhas, this._ajustesIcones, this._ajustesAnimacoes])
            a.connectObject('changed', (_a, chave) => {
                if (chave !== 'extensoes-pausadas')
                    this._agendar();
            }, this);
        this._interface.connectObject('changed::color-scheme', () => this._agendar(), this);
        lm.connectObject('monitors-changed', () => {
            this._topo.monitoresMudaram();
            this._dock.monitoresMudaram();
            this._esconder.monitoresMudaram();
            this._agendar();
        }, this);
        // O GNOME recoloca os itens no painel quando o modo da sessão muda.
        Main.sessionMode.connectObject('updated', () => {
            this._originais = [];
            this._distribuir();
        }, this);

        this._perfis = new Perfis(this.dir);
        this._perfis.criarPrimeiro();
        this._menuVisual = new MenuVisual(this, this._ajustes, this._perfis);

        this._aplicar();
        // As outras extensões podem ser carregadas depois desta.
        Main.extensionManager.connectObject('extension-state-changed', (_g, ext) => {
            if (!CONFLITANTES.includes(ext.uuid))
                return;
            if (ext.state === ExtensionState.ACTIVE)
                this._agendarPausa();
            else if (ext.state === ExtensionState.INACTIVE)
                this._agendar();
        }, this);
        this._agendarPausa();
    }

    _agendarPausa() {
        if (this._pausaId)
            return;
        this._pausaId = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            this._pausaId = 0;
            this._pausarConflitantes();
            return GLib.SOURCE_REMOVE;
        });
    }

    _pausarConflitantes() {
        const pausadas = new Set(this._ajustes.get_strv('extensoes-pausadas'));
        for (const uuid of CONFLITANTES) {
            const ativa = Main.extensionManager.lookup(uuid)?.state === ExtensionState.ACTIVE;
            if (ativa && Main.extensionManager.disableExtension(uuid))
                pausadas.add(uuid);
        }
        this._ajustes.set_strv('extensoes-pausadas', [...pausadas]);
    }

    _religarConflitantes(ajustes) {
        // O GNOME também chama disable() ao bloquear a tela e ao reordenar extensões.
        // Só religa as outras quando esta foi mesmo desligada nas configurações.
        const uuid = this.uuid;
        if (global.settings.get_strv('enabled-extensions').includes(uuid) &&
            !global.settings.get_strv('disabled-extensions').includes(uuid) &&
            !global.settings.get_boolean('disable-user-extensions'))
            return;
        const pausadas = ajustes.get_strv('extensoes-pausadas');
        ajustes.set_strv('extensoes-pausadas', []);
        pausadas.forEach(u => Main.extensionManager.enableExtension(u));
    }

    _criarDock() {
        this._dockAtor = new St.BoxLayout({
            name: 'panel', style_class: 'bf-dock', reactive: true, track_hover: true,
        });
        this._previa = new PreviaJanelas(() => {
            const area = this._dock.area;
            return {...area, y: area.y - this._apps.sobra};
        });
        this._menu = new St.Button({
            style_class: 'panel-button bf-menu', can_focus: true, y_expand: true,
            accessible_name: 'Mostrar aplicativos',
        });
        this._menu.connect('clicked', () => {
            if (Main.overview.visible && Main.overview.dash.showAppsButton.checked)
                Main.overview.hide();
            else
                Main.overview.showApps();
        });
        this._apps = new Aplicativos(this._fonte, this._previa);
        this._estado = new St.BoxLayout({y_expand: true});
        this._sepLancador = new Separador('lancador');
        this._sepEstado = new Separador('estado');
        this._dockAtor.add_child(this._menu);
        this._dockAtor.add_child(this._sepLancador);
        this._dockAtor.add_child(this._apps);
        this._dockAtor.add_child(new St.Widget({x_expand: true}));
        this._dockAtor.add_child(this._sepEstado);
        this._dockAtor.add_child(this._estado);
        this._apps.connectObject(
            'child-added', () => this._agendarIcones(),
            'child-removed', () => this._agendarIcones(), this);

        Main.layoutManager.addChrome(this._dockAtor, {trackFullscreen: true});
        this._contorno = criarContorno(this._dockAtor);
        this._fundo = new St.Widget({name: 'bfFundo', style_class: 'bf-fundo', reactive: false});
        this._fundo.add_constraint(new Clutter.BindConstraint({
            source: this._dockAtor, coordinate: Clutter.BindCoordinate.ALL,
        }));
        Main.layoutManager.addChrome(this._fundo, {trackFullscreen: true});
        Main.layoutManager.uiGroup.set_child_below_sibling(this._fundo, this._contorno);
        this._dock = new Barra('dock', this._dockAtor, this._ajustesDock,
            () => this._dockAtor.get_preferred_width(-1)[1], this._fundo);
        this._ligacoes = [this._contorno, this._fundo].flatMap(a => acompanhar(this._dockAtor, a));
        this._ampliacao = new Ampliacao(this._dockAtor, () => [
            {ator: this._menu, caixa: this._menu.child},
            {ator: this._sepLancador, caixa: null},
            ...this._apps.itens,
        ]);
        Main.ctrlAltTabManager.addGroup(this._dockAtor, 'Dock', 'view-app-grid-symbolic');
    }

    // Enquanto algo da barra está em uso, ela não se esconde.
    _emUso(barra) {
        if (barra === this._dock && (this._previa.aberta || this._apps.menuAberto))
            return true;
        return Object.values(Main.panel.statusArea).some(i =>
            i?.menu?.isOpen && barra.ator.contains(i));
    }

    _aplicarAnimacoes() {
        const a = this._ajustesAnimacoes;
        const crescer = a.get_boolean('crescer');
        const fator = crescer ? a.get_int('crescer-tamanho') / 100 : 1;
        this._fator = fator;
        this._ampliacao.definir(fator, a.get_boolean('crescer-vizinhos'));
        if (crescer)
            this._dockAtor.add_style_class_name('bf-crescer');
        else
            this._dockAtor.remove_style_class_name('bf-crescer');
        this._previa.definir(a.get_boolean('previa'), a.get_int('previa-tamanho'), a.get_int('previa-espera'));
        this._esconder.configurar(a.get_int('esconder-duracao'), a.get_int('esconder-espera'));
    }

    _agendar() {
        if (this._agendado)
            return;
        this._agendado = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            this._agendado = 0;
            this._aplicar();
            return GLib.SOURCE_REMOVE;
        });
    }

    _agendarIcones() {
        if (this._iconesId)
            return;
        this._iconesId = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            this._iconesId = 0;
            this._ajustarIcones();
            return GLib.SOURCE_REMOVE;
        });
    }

    _paleta(parte) {
        return this._ajustes.get_boolean(`cores-automaticas-${parte}`) ? this._cores?.paleta ?? null : null;
    }

    _aplicar() {
        const automaticas = this._ajustes.get_boolean('cores-automaticas');
        if (automaticas && !this._cores) {
            this._cores = new CoresAutomaticas(() => this._agendar());
        } else if (!automaticas && this._cores) {
            this._cores.destroy();
            this._cores = null;
        }
        this._distribuir();
        this._carregarEstilo();
        this._aplicarLinhas();
        this._aplicarAnimacoes();
        this._aplicarIcones();
        Main.panel.height = this._topo.altura;
        this._topo.aplicar();
        this._ajustarIcones();
        this._dock.aplicar();
        this._esconderDashDaVisaoGeral();
    }

    get _escuro() {
        const modo = this._ajustes.get_string('tema');
        return modo === 'sistema'
            ? this._interface.get_string('color-scheme') === 'prefer-dark'
            : modo === 'escuro';
    }

    _aplicarLinhas() {
        const estilo = lerEstilo(this._ajustesLinhas, this._escuro, this._paleta('linhas'));
        this._contorno.definir(estilo, this._dock.raio);
        this._sepLancador.definir(estilo);
        this._sepEstado.definir(estilo, this._estado.get_n_children() > 0);
        this._apps.definirLinhas(estilo);
    }

    _aplicarIcones() {
        const [tema, fator] = [this._fonte.atualizar(), this._fonte.definirFator(this._fator)];
        this._apps.atualizarIcones(tema || fator);

        const gicon = this._fonte.lancador();
        const tamanho = Math.max(12, Math.round(
            this._dock.altura * this._ajustesIcones.get_int('lancador-tamanho') / 100));
        const style = this._ajustesIcones.get_boolean('lancador-cor-propria')
            ? `color: ${rgba(this._ajustesIcones.get_string('lancador-cor'), 1)} !important;` : null;
        const marca = [gicon.to_string(), tamanho, style, this._fator].join();
        if (marca === this._marcaLancador)
            return;
        this._marcaLancador = marca;
        this._menu.child = new CaixaIcone(
            t => new St.Icon({gicon, icon_size: t, style}), tamanho, this._fator);
    }

    // Reduz os ícones quando há aplicativos demais para a largura disponível.
    _ajustarIcones() {
        const n = this._apps.quantidade;
        let tamanho = Math.max(16, this._dock.altura - 20);
        const limite = this._ajustesDock.get_boolean('largura-automatica')
            ? this._dock.larguraMaxima
            : Math.min(this._dock.larguraMaxima, Main.layoutManager.primaryMonitor.width *
                this._ajustesDock.get_int('largura') / 100);
        const resto = this._menu.get_preferred_width(-1)[1] +
            this._estado.get_preferred_width(-1)[1] + 8 +
            this._sepLancador.ocupado + this._sepEstado.ocupado + this._apps.separador.ocupado;
        if (n > 0)
            tamanho = Math.min(tamanho, Math.floor((limite - resto) / n) - 10);
        tamanho = Math.max(12, tamanho);
        this._apps.definirTamanho(tamanho);
        // O ícone cresce a partir da base, que fica a uns 10 px do fim da dock.
        this._apps.sobra = Math.max(0, Math.ceil(tamanho * this._fator + 10 - this._dock.altura));
    }

    _distribuir() {
        const papeis = {areas: 'activities', sistema: 'quickSettings', relogio: 'dateMenu'};
        const certo = Object.entries(papeis).every(([chave, papel]) => {
            const item = Main.panel.statusArea[papel]?.container;
            return !item || (item.get_parent() === this._estado) ===
                (this._ajustes.get_string(chave) === 'dock');
        });
        if (certo)
            return;

        this._devolver();
        // A ordem é a que aparece na dock, da esquerda para a direita.
        for (const [chave, papel] of [
            ['areas', 'activities'], ['sistema', 'quickSettings'], ['relogio', 'dateMenu']]) {
            const item = Main.panel.statusArea[papel]?.container;
            const pai = item?.get_parent();
            if (!pai || this._ajustes.get_string(chave) !== 'dock')
                continue;
            this._originais.push({item, pai, indice: pai.get_children().indexOf(item)});
            pai.remove_child(item);
            this._estado.add_child(item);
        }
    }

    _devolver() {
        for (const {item, pai, indice} of this._originais.reverse()) {
            if (item.get_parent() !== this._estado)
                continue;
            this._estado.remove_child(item);
            pai.insert_child_at_index(item, Math.min(indice, pai.get_n_children()));
        }
        this._originais = [];
    }

    _carregarEstilo() {
        const escuro = this._escuro;
        const paleta = this._paleta('barras');
        const recuo = this._ajustesLinhas.get_boolean('contorno')
            ? this._ajustesLinhas.get_int('contorno-espessura') : 0;
        const css = this._topo.css(escuro, 0, paleta) + this._dock.css(escuro, recuo, paleta);
        if (css === this._css)
            return;
        this._css = css;

        this._descarregarEstilo();
        const pasta = GLib.build_filenamev([GLib.get_user_cache_dir(), 'barras-flutuantes']);
        GLib.mkdir_with_parents(pasta, 0o700);
        const arquivo = Gio.File.new_for_path(GLib.build_filenamev([pasta, 'estilo.css']));
        arquivo.replace_contents(new TextEncoder().encode(css), null, false,
            Gio.FileCreateFlags.REPLACE_DESTINATION, null);
        St.ThemeContext.get_for_stage(global.stage).get_theme().load_stylesheet(arquivo);
        this._arquivoCss = arquivo;
    }

    _descarregarEstilo() {
        if (this._arquivoCss)
            St.ThemeContext.get_for_stage(global.stage).get_theme().unload_stylesheet(this._arquivoCss);
        this._arquivoCss = null;
    }

    // A dock flutuante continua visível na visão geral e ocupa o lugar da dash.
    _esconderDashDaVisaoGeral() {
        // Sem espaço reservado, a barra do topo cobriria o campo de busca.
        this._busca ??= Main.overview._overview?.controls?._searchEntryBin ?? null;
        if (this._busca)
            this._busca.style = this._topo.reserva ? null : `margin-top: ${this._topo.espaco}px;`;
        // A dock do Ubuntu troca Main.overview.dash por um objeto próprio enquanto está ativa.
        const dash = Main.overview.dash;
        if (!dash?._dashContainer)
            return;
        this._dash = dash;
        // Só desloca o conteúdo: se ele for ocultado, a dash falha ao medir os ícones.
        dash.opacity = 0;
        dash._dashContainer.translation_y = 10000;
        dash.height = this._dock.espaco;
    }

    disable() {
        if (this._agendado)
            GLib.source_remove(this._agendado);
        this._agendado = 0;
        if (this._pausaId)
            GLib.source_remove(this._pausaId);
        this._pausaId = 0;
        if (this._iconesId)
            GLib.source_remove(this._iconesId);
        this._iconesId = 0;

        for (const a of [this._ajustes, this._ajustesTopo, this._ajustesDock,
            this._ajustesLinhas, this._ajustesIcones, this._ajustesAnimacoes, this._interface,
            Main.layoutManager, Main.sessionMode, Main.extensionManager])
            a.disconnectObject(this);
        this._cores?.destroy();
        this._cores = null;
        this._menuVisual.destroy();
        this._menuVisual = this._perfis = null;
        this._esconder.destroy();
        this._ampliacao.destroy();
        this._previa.destroy();
        this._esconder = this._ampliacao = this._previa = null;

        this._devolver();
        Main.ctrlAltTabManager.removeGroup(this._dockAtor);
        this._ligacoes.forEach(l => l.unbind());
        this._ligacoes = null;
        removerChrome(this._contorno);
        this._contorno = this._sepLancador = this._sepEstado = null;
        this._dock.destroy();
        removerChrome(this._fundo);
        this._fundo = this._marcaLancador = null;
        this._apps.disconnectObject(this);
        removerChrome(this._dockAtor);

        this._topo.destroy();
        this._descarregarEstilo();
        this._css = null;
        this._dadosPainel.affectsStruts = true;
        Main.panel.remove_style_class_name('bf-topo');
        Main.panel.height = -1;
        Main.layoutManager._updateBoxes();
        Main.layoutManager._queueUpdateRegions();

        if (this._busca)
            this._busca.style = null;
        this._busca = null;
        if (this._dash) {
            this._dash._dashContainer.translation_y = 0;
            this._dash.opacity = 255;
            this._dash.height = -1;
        }
        this._dash = null;

        this._religarConflitantes(this._ajustes);

        this._dock = this._topo = this._dockAtor = this._menu = this._apps = this._estado = null;
        this._ajustes = this._ajustesTopo = this._ajustesDock = this._interface = null;
        this._ajustesLinhas = this._ajustesIcones = this._ajustesAnimacoes = this._fonte = null;
        this._dadosPainel = null;
        this._originais = [];
    }
}
