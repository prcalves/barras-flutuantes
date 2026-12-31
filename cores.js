// Cores automáticas: acompanha o papel de parede à mostra e avisa quando a paleta muda.
// Os ajustes de cor do usuário nunca são alterados; a paleta só vale enquanto está ligada.
import Gio from 'gi://Gio';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {paletaDeCores, paletaDeImagem} from './paleta.js';

const AURORA = 'aurora-viva@prcalves.github.io';
const LIMITE_MEMORIA = 40;

export class CoresAutomaticas {
    constructor(aoMudar) {
        this.paleta = null;
        this._aoMudar = aoMudar;
        this._memoria = new Map();
        this._fundo = new Gio.Settings({schema_id: 'org.gnome.desktop.background'});
        this._interface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        this._fundo.connectObject('changed', () => this._atualizar(), this);
        this._interface.connectObject('changed::color-scheme', () => this._atualizar(), this);
        Main.extensionManager.connectObject('extension-state-changed', (_g, ext) => {
            if (ext.uuid === AURORA)
                this._seguirAurora();
        }, this);
        this._seguirAurora();
    }

    _seguirAurora() {
        const aurora = Main.extensionManager.lookup(AURORA)?.stateObj ?? null;
        const avisos = aurora?.avisos ?? null;
        if (avisos !== this._avisos) {
            this._avisos?.disconnectObject(this);
            this._avisos = avisos;
            avisos?.connectObject('fundo-mudou', () => this._atualizar(), this);
        }
        this._aurora = avisos ? aurora : null;
        this._atualizar();
    }

    // O que está à mostra: o fundo da Aurora viva ou, sem ela, o papel de parede do GNOME.
    _fundoAtual() {
        if (this._aurora?.fundoAtual)
            return this._aurora.fundoAtual;
        const escuro = this._interface.get_string('color-scheme') === 'prefer-dark';
        const uri = this._fundo.get_string(escuro ? 'picture-uri-dark' : 'picture-uri');
        return {caminho: uri ? Gio.File.new_for_uri(uri).get_path() : null};
    }

    async _atualizar() {
        const {cores, caminho, recorte} = this._fundoAtual();
        const chave = cores ? cores.join() : caminho;
        if (chave === this._chave)
            return;
        this._chave = chave;
        this._cancelavel?.cancel();
        const cancelavel = this._cancelavel = new Gio.Cancellable();

        let paleta = this._memoria.get(chave) ?? null;
        try {
            if (!paleta && cores)
                paleta = paletaDeCores(cores);
            else if (!paleta && caminho)
                paleta = await this._ler(caminho, recorte, cancelavel);
        } catch (e) {
            if (!cancelavel.is_cancelled())
                console.warn(`Barras flutuantes: sem cores de ${caminho}: ${e.message}`);
        }
        if (cancelavel.is_cancelled())
            return;
        if (paleta) {
            if (this._memoria.size >= LIMITE_MEMORIA)
                this._memoria.clear();
            this._memoria.set(chave, paleta);
        }
        this.paleta = paleta;
        this._aoMudar();
    }

    _ler(caminho, recorte, cancelavel) {
        const arquivo = c => Gio.File.new_for_path(c);
        return paletaDeImagem(arquivo(caminho), recorte ? arquivo(recorte) : null, cancelavel);
    }

    destroy() {
        this._cancelavel?.cancel();
        this._avisos?.disconnectObject(this);
        this._fundo.disconnectObject(this);
        this._interface.disconnectObject(this);
        Main.extensionManager.disconnectObject(this);
        this._avisos = this._aurora = this._aoMudar = null;
    }
}
