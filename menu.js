// Botão "Visual" no menu do sistema: troca de perfil e cores automáticas com um clique.
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {QuickMenuToggle, SystemIndicator} from 'resource:///org/gnome/shell/ui/quickSettings.js';

const BotaoVisual = GObject.registerClass(
class BFBotaoVisual extends QuickMenuToggle {
    _init(extensao, ajustes, perfis) {
        const gicon = new Gio.FileIcon({
            file: extensao.dir.get_child('icones').get_child('barras-symbolic.svg'),
        });
        super._init({title: 'Visual', gicon, menuButtonAccessibleName: 'Escolher visual'});
        this._perfis = perfis;
        this.menu.setHeader(gicon, 'Visual', 'Barras, linhas, ícones e papel de parede');

        this._secao = new PopupMenu.PopupMenuSection();
        this.menu.addMenuItem(this._secao);
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        this._cores = new PopupMenu.PopupSwitchMenuItem('Cores do papel de parede',
            ajustes.get_boolean('cores-automaticas'));
        this._cores.connect('toggled', (_i, ligado) => ajustes.set_boolean('cores-automaticas', ligado));
        ajustes.connectObject('changed::cores-automaticas', () =>
            this._cores.setToggleState(ajustes.get_boolean('cores-automaticas')), this);
        this.menu.addMenuItem(this._cores);
        this.menu.addAction('Salvar e gerenciar perfis', () => {
            Main.panel.closeQuickSettings();
            extensao.openPreferences();
        });

        this.connect('clicked', () => this.menu.open());
        this.menu.connect('open-state-changed', (_m, aberto) => {
            if (aberto)
                this._montar();
        });
        Main.panel.statusArea.quickSettings.menu.connectObject('open-state-changed',
            (_m, aberto) => aberto && this._mostrarNome(), this);
    }

    _mostrarNome() {
        this.subtitle = this._perfis.emUso()?.nome ?? 'Não salvo';
    }

    _montar() {
        this._secao.removeAll();
        const lista = this._perfis.listar();
        const emUso = this._perfis.emUso(lista)?.id;
        let prontos = false;
        for (const {id, nome, pronto} of lista) {
            if (pronto && !prontos)
                this._secao.addMenuItem(new PopupMenu.PopupSeparatorMenuItem('Prontos'));
            prontos ||= pronto;
            const item = new PopupMenu.PopupMenuItem(nome);
            item.setOrnament(id === emUso ? PopupMenu.Ornament.CHECK : PopupMenu.Ornament.NONE);
            item.connect('activate', () => {
                try {
                    this.subtitle = this._perfis.aplicar(id);
                } catch (e) {
                    Main.notifyError('Não foi possível trocar o visual', e.message);
                }
            });
            this._secao.addMenuItem(item);
        }
    }
});

export const MenuVisual = GObject.registerClass(
class BFMenuVisual extends SystemIndicator {
    _init(extensao, ajustes, perfis) {
        super._init();
        this.quickSettingsItems.push(new BotaoVisual(extensao, ajustes, perfis));
        Main.panel.statusArea.quickSettings.addExternalIndicator(this);
    }

    destroy() {
        this.quickSettingsItems.forEach(i => i.destroy());
        super.destroy();
    }
});
