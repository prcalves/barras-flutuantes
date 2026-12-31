// Barras que se escondem sozinhas e voltam quando o ponteiro empurra a borda da tela.
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';

import * as Layout from 'resource:///org/gnome/shell/ui/layout.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const INTERVALO = 120;
const PRESSAO = 80;     // pixels empurrados contra a borda
const TEMPO_PRESSAO = 1000;
const FOLGA = 10;

class Vigia {
    constructor(barra, segurar) {
        this.barra = barra;
        this._segurar = segurar;
        this.escondida = false;
        this._relogioId = 0;
    }

    configurar(modo, duracao, espera) {
        this.modo = modo;
        this._duracao = duracao;
        this._espera = espera;
        if (modo === 'nunca')
            this._removerBarreira();
        else if (!this._barreira)
            this._criarBarreira();
        this.decidir();
    }

    _criarBarreira() {
        const m = Main.layoutManager.primaryMonitor;
        if (!m)
            return;
        const topo = this.barra.id === 'topo';
        const y = topo ? m.y : m.y + m.height;
        this._pressao = new Layout.PressureBarrier(PRESSAO, TEMPO_PRESSAO,
            Shell.ActionMode.NORMAL | Shell.ActionMode.POPUP);
        this._barreira = new Meta.Barrier({
            backend: global.backend,
            x1: m.x, x2: m.x + m.width, y1: y, y2: y,
            directions: topo ? Meta.BarrierDirection.POSITIVE_Y : Meta.BarrierDirection.NEGATIVE_Y,
        });
        this._pressao.addBarrier(this._barreira);
        this._pressao.connect('trigger', () => {
            const [, , botoes] = global.get_pointer();
            // Não atrapalha tela cheia nem quem arrasta uma janela até a borda.
            if (Main.layoutManager.primaryMonitor?.inFullscreen ||
                botoes & Clutter.ModifierType.BUTTON1_MASK)
                return;
            this.revelar();
        });
    }

    _removerBarreira() {
        this._pressao?.destroy();
        this._barreira?.destroy();
        this._pressao = this._barreira = null;
    }

    monitoresMudaram() {
        if (!this._barreira)
            return;
        this._removerBarreira();
        this._criarBarreira();
    }

    _coberta() {
        const g = this.barra.area;
        const mesa = global.workspace_manager.get_active_workspace();
        return !!g && mesa.list_windows().some(j => {
            if (j.minimized || j.skip_taskbar || j.get_window_type() === Meta.WindowType.DESKTOP)
                return false;
            const r = j.get_frame_rect();
            return r.x < g.x + g.width && r.x + r.width > g.x &&
                r.y < g.y + g.height && r.y + r.height > g.y;
        });
    }

    _livre() {
        return this.modo === 'nunca' || Main.overview.visible ||
            (this.modo === 'janelas' && !this._coberta());
    }

    _ponteiroDentro() {
        const g = this.barra.area;
        const m = Main.layoutManager.primaryMonitor;
        if (!g || !m)
            return false;
        const [x, y] = global.get_pointer();
        if (x < g.x - FOLGA || x > g.x + g.width + FOLGA)
            return false;
        return this.barra.id === 'topo'
            ? y >= m.y && y < g.y + g.height + FOLGA
            : y > g.y - FOLGA && y <= m.y + m.height;
    }

    decidir() {
        if (Main.layoutManager._startingUp)
            return;
        if (this._livre()) {
            this._pararRelogio();
            this._mostrar(this._duracao);
        } else if (!this.escondida) {
            this._iniciarRelogio();
        }
    }

    revelar(imediato = false) {
        if (this.modo === 'nunca')
            return;
        this._mostrar(imediato ? 0 : this._duracao);
        this.decidir();
    }

    // Só roda enquanto a barra está à mostra com uma janela por baixo.
    _iniciarRelogio() {
        this._ultimoUso = GLib.get_monotonic_time();
        if (this._relogioId)
            return;
        this._relogioId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, INTERVALO, () => {
            const agora = GLib.get_monotonic_time();
            if (this._ponteiroDentro() || this._segurar(this.barra))
                this._ultimoUso = agora;
            if (agora - this._ultimoUso < this._espera * 1000)
                return GLib.SOURCE_CONTINUE;
            this._relogioId = 0;
            this.escondida = true;
            this.barra.deslizar(true, this._duracao);
            return GLib.SOURCE_REMOVE;
        });
    }

    _pararRelogio() {
        if (this._relogioId)
            GLib.source_remove(this._relogioId);
        this._relogioId = 0;
    }

    _mostrar(duracao) {
        if (!this.escondida)
            return;
        this.escondida = false;
        this.barra.deslizar(false, duracao);
    }

    destroy() {
        this._pararRelogio();
        this._removerBarreira();
        this.escondida = false;
        this.barra.deslizar(false, 0);
    }
}

export class Esconder {
    // segurar(barra): true enquanto algo da barra está em uso, como um menu aberto.
    constructor(barras, segurar) {
        this._vigias = barras.map(b => new Vigia(b, segurar));
        this._janelas = null;
        this._conferirId = 0;
        const todas = () => this._vigias.forEach(v => v.decidir());
        Main.overview.connectObject('showing', todas, 'hidden', todas, this);
        Main.layoutManager.connectObject('startup-complete', todas, this);
        // Teclado: menus abertos por atalho e foco com Ctrl+Alt+Tab.
        for (const papel of ['quickSettings', 'dateMenu']) {
            const item = Main.panel.statusArea[papel];
            item?.menu?.connectObject?.('open-state-changed', (_m, aberto) => {
                if (aberto)
                    this._vigias.find(v => v.barra.ator.contains(item))?.revelar(true);
            }, this);
        }
        global.stage.connectObject('notify::key-focus', () => {
            const foco = global.stage.get_key_focus();
            if (foco)
                this._vigias.find(v => v.escondida && v.barra.ator.contains(foco))?.revelar();
        }, this);
    }

    configurar(duracao, espera) {
        const modos = this._vigias.map(v => v.barra.ajustes.get_string('esconder'));
        if (modos.includes('janelas'))
            this._seguirJanelas();
        else
            this._soltarJanelas();
        this._vigias.forEach((v, i) => v.configurar(modos[i], duracao, espera));
    }

    monitoresMudaram() {
        this._vigias.forEach(v => v.monitoresMudaram());
    }

    _agendar() {
        if (this._conferirId)
            return;
        this._conferirId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, INTERVALO, () => {
            this._conferirId = 0;
            this._vigias.forEach(v => v.decidir());
            return GLib.SOURCE_REMOVE;
        });
    }

    _seguirJanelas() {
        if (this._janelas)
            return;
        this._janelas = new Set();
        global.display.connectObject('window-created', (_d, j) => {
            this._seguir(j);
            this._agendar();
        }, this);
        global.workspace_manager.connectObject('active-workspace-changed', () => this._agendar(), this);
        global.get_window_actors().forEach(a => this._seguir(a.meta_window));
    }

    _seguir(janela) {
        if (!janela || this._janelas.has(janela))
            return;
        this._janelas.add(janela);
        const conferir = () => this._agendar();
        janela.connectObject(
            'position-changed', conferir, 'size-changed', conferir,
            'notify::minimized', conferir, 'workspace-changed', conferir,
            'unmanaged', () => {
                this._janelas?.delete(janela);
                janela.disconnectObject(this);
                this._agendar();
            }, this);
    }

    _soltarJanelas() {
        if (!this._janelas)
            return;
        this._janelas.forEach(j => j.disconnectObject(this));
        this._janelas = null;
        global.display.disconnectObject(this);
        global.workspace_manager.disconnectObject(this);
    }

    destroy() {
        if (this._conferirId)
            GLib.source_remove(this._conferirId);
        this._conferirId = 0;
        this._soltarJanelas();
        for (const papel of ['quickSettings', 'dateMenu'])
            Main.panel.statusArea[papel]?.menu?.disconnectObject?.(this);
        for (const o of [Main.overview, Main.layoutManager, global.stage])
            o.disconnectObject(this);
        this._vigias.forEach(v => v.destroy());
        this._vigias = [];
    }
}
