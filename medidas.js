// Lugar de uma barra na tela. A extensão e a prévia da janela de ajustes usam a mesma conta.

// monitor: {x, y, width, height}; larguraNatural(): largura do conteúdo da barra.
export function geometria(id, ajustes, monitor, larguraNatural) {
    const margem = ajustes.get_int('margem');
    const maximo = monitor.width - 2 * margem;
    const desejada = ajustes.get_boolean('largura-automatica')
        ? larguraNatural()
        : monitor.width * ajustes.get_int('largura') / 100;
    const width = Math.round(Math.min(maximo, desejada));
    const height = ajustes.get_int('altura');
    return {
        x: monitor.x + margem + Math.round((maximo - width) * ajustes.get_int('posicao') / 100),
        y: id === 'topo' ? monitor.y + margem : monitor.y + monitor.height - margem - height,
        width, height,
    };
}

export function raioDaBarra(ajustes) {
    return Math.min(ajustes.get_int('raio'), Math.floor(ajustes.get_int('altura') / 2));
}
