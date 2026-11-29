import { readFileSync } from 'node:fs';
import { ajustar, formatar, rendimento } from './public/rendimento.js';

export function dimensoesJpeg(bytes) {
  if (bytes.readUInt16BE(0) !== 0xffd8 || bytes.readUInt16BE(bytes.length - 2) !== 0xffd9) throw new Error('A foto não é um JPEG completo.');
  let i = 2;
  while (i + 9 < bytes.length && bytes[i] === 255) {
    const marcador = bytes[i + 1];
    if ([0xc0,0xc1,0xc2].includes(marcador)) {
      const altura = bytes.readUInt16BE(i + 5), largura = bytes.readUInt16BE(i + 7), canais = bytes[i + 9];
      if (altura > 0 && largura > 0 && [1,3].includes(canais)) return {altura,largura,canais};
      break;
    }
    const tamanho = bytes.readUInt16BE(i + 2);
    if (tamanho < 2 || marcador === 0xda) break;
    i += tamanho + 2;
  }
  throw new Error('Não foi possível ler a foto JPEG.');
}

const codificar = texto => Buffer.from(String(texto).replace(/[‘’]/g,"'").replace(/[“”]/g,'"').replace(/[–—]/g,'-').replace(/…/g,'...').replace(/[^\x20-\xff]/gu,'?'), 'latin1').toString('hex');
const largura = 595.28, altura = 841.89, margem = 43, direita = largura - 36, area = direita - margem;
const bytes = texto => Buffer.from(texto, 'ascii');
const regular = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
const negrito = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584];
const chocolate = '0.33 0.22 0.18';
const tinta = '0.13 0.12 0.11';
function medir(texto, tamanho, forte) {
  const tabela = forte ? negrito : regular;
  const codificado = Buffer.from(codificar(texto), 'hex').toString('latin1').normalize('NFD').replace(/\p{M}/gu, '');
  return [...codificado].reduce((total, letra) => total + (tabela[letra.charCodeAt(0) - 32] ?? 1000), 0) * tamanho / 1000;
}

function linhas(texto, tamanho, forte = false, limite = area) {
  return String(texto).split(/\r?\n/).flatMap(paragrafo => {
    const grupo = [];
    let linha = '';
    for (const palavra of paragrafo.trim().split(/\s+/)) {
      const candidata = linha ? linha + ' ' + palavra : palavra;
      if (medir(candidata, tamanho, forte) <= limite) {
        linha = candidata;
        continue;
      }
      if (linha) grupo.push(linha);
      linha = '';
      for (const letra of palavra) {
        if (linha && medir(linha + letra, tamanho, forte) > limite) {
          grupo.push(linha);
          linha = '';
        }
        linha += letra;
      }
    }
    return [...grupo, linha];
  });
}

export function gerarPdf(ficha, desejado, data = new Date()) {
  if (!ficha.nome || !ficha.ingredientes.length || !ficha.etapas.length) throw new Error('Cadastre pelo menos um ingrediente e uma etapa para exportar.');
  const { ingredientes, lotes } = ajustar(ficha, desejado);
  const objetos = [null, null, bytes('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'),
    bytes('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>')];
  const gravar = objeto => objetos.push(objeto);
  const stream = (dados, atributos = '') => Buffer.concat([bytes('<< /Length ' + dados.length + ' ' + atributos + ' >>\nstream\n'), dados, bytes('\nendstream')]);
  const cacheFotos = new Map();
  const pagina = {comandos:[], fotos:new Set()};
  let y;
  const rendimentoEscolhido = rendimento(desejado, ficha.unidade);
  const topo = altura - 105;
  const limiteInferior = 62;
  function linha(texto, x, pos, tamanho, forte = false, cor = tinta) {
    pagina.comandos.push('BT /F' + (forte ? 2 : 1) + ' ' + tamanho + ' Tf ' + cor + ' rg ' + x + ' ' + pos + ' Td <' + codificar(texto) + '> Tj ET');
  }
  function traco(pos) {
    pagina.comandos.push('0.67 0.65 0.63 RG 0.6 w ' + margem + ' ' + pos + ' m ' + direita + ' ' + pos + ' l S');
  }
  function prepararImagem(origem, maxAltura, maxLargura = area) {
    if (!origem) return null;
    if (!cacheFotos.has(origem)) {
      const dados = origem.startsWith('data:') ? Buffer.from(origem.split(',')[1], 'base64') : readFileSync(new URL('./public' + origem, import.meta.url));
      const {largura,altura,canais} = dimensoesJpeg(dados);
      const id = gravar(stream(dados, '/Type /XObject /Subtype /Image /Width ' + largura + ' /Height ' + altura +
        ' /ColorSpace ' + (canais === 3 ? '/DeviceRGB' : '/DeviceGray') + ' /BitsPerComponent 8 /Filter /DCTDecode'));
      cacheFotos.set(origem, {id,largura,altura});
    }
    const foto = cacheFotos.get(origem);
    const escala = Math.min(maxLargura / foto.largura, maxAltura / foto.altura);
    return {id:foto.id, h:foto.altura * escala, w:foto.largura * escala};
  }
  const esquerda = margem;
  const borda = direita;
  const larguraUtil = area;
  const colunaA = larguraUtil * 0.36;
  const intervalo = 23;
  const xPreparo = esquerda + colunaA + intervalo;
  const colunaB = borda - xPreparo;
  const alto = altura - 33;
  const baixo = 48;
  y = alto;
  function bloco(texto, x, w, tamanho = 10, forte = false, cor = tinta, depois = 5) {
    for (const parte of linhas(texto, tamanho, forte, w)) {
      linha(parte, x, y, tamanho, forte, cor);
      y -= tamanho + 3;
    }
    y -= depois;
  }
  function divisoria(x, w, pos = y) {
    pagina.comandos.push('0.74 0.71 0.68 RG 0.55 w ' + x + ' ' + pos + ' m ' + (x+w) + ' ' + pos + ' l S');
  }
  function titulo(texto,x,w) {
    bloco(texto,x,w,12,true,chocolate,3);
    divisoria(x,w,y + 5);
    y -= 8;
  }
  function retrato(origem,maxAltura,maxLargura,x) {
    const foto = prepararImagem(origem,maxAltura,maxLargura);
    if (!foto) return;
    pagina.fotos.add(foto.id);
    pagina.comandos.push('q ' + foto.w + ' 0 0 ' + foto.h + ' ' + x + ' ' + (y - foto.h + 5) + ' cm /I' + foto.id + ' Do Q');
    y -= foto.h + 8;
  }
  bloco('FICHAS TÉCNICAS  /  CONFEITARIA', esquerda, larguraUtil, 8, true, chocolate, 13);
  bloco(ficha.nome, esquerda, larguraUtil, 23, true, chocolate);
  bloco('Rendimento selecionado: ' + rendimentoEscolhido, esquerda, larguraUtil, 13, true, tinta, 4);
  bloco([ficha.categoria,'Versão ' + ficha.versao + '.0','Gerado em ' + data.toLocaleDateString('pt-BR',{timeZone:'America/Sao_Paulo'})].filter(Boolean).join(' | '),esquerda,larguraUtil,8.5,false,tinta,5);
  if (ficha.descricao) bloco(ficha.descricao,esquerda,larguraUtil,9,false,tinta,7);
  divisoria(esquerda,larguraUtil,y + 4);
  y -= 11;
  const inicioColunas = y;

  retrato(ficha.capa,87,colunaA,esquerda);
  titulo('Rendimento',esquerda,colunaA);
  for (const [rotulo, valor] of [
    ['Receita-base',rendimento(ficha.base,ficha.unidade)], ['Peso ou tamanho por unidade',ficha.peso], ['Forma',ficha.forma],
    ['Capacidade por lote',ficha.lote && rendimento(ficha.lote,ficha.unidade)], ['Lotes necessários',lotes]
  ]) {
    if (valor) bloco(rotulo + ': ' + valor,esquerda,colunaA,9,false,tinta,2);
  }
  y -= 7;
  titulo('Ingredientes',esquerda,colunaA);
  const larguraNome = colunaA * 0.61;
  for (const item of ingredientes) {
    const valor = formatar(item.ajustada) + ' ' + item.unidade + (item.fracao ? ' *' : '');
    const tamanho = Math.min(10, (colunaA - larguraNome - 8)/medir(valor,1,true));
    linha(valor,esquerda + colunaA - medir(valor,tamanho,true),y,tamanho,true);
    bloco(item.nome,esquerda,larguraNome,9.5,false,tinta,5);
    divisoria(esquerda,colunaA,y + 10);
  }
  if (ingredientes.some(item => item.fracao)) bloco('* Há ingredientes em unidades fracionadas.',esquerda,colunaA,8.5,true);
  y -= 7;
  const finais = [['Montagem e acabamento',ficha.montagem], ['Conservação',ficha.conservacao], ['Validade',ficha.validade], ['Observações',ficha.observacoes]].filter(([,valor]) => valor);
  if (finais.length || ficha.final) {
    titulo('Informações finais',esquerda,colunaA);
    for (const [chave,valor] of finais) bloco(chave + ': ' + valor,esquerda,colunaA,9,false,tinta,5);
    if (ficha.final) {
      bloco('Padrão final',esquerda,colunaA,9,true,tinta,3);
      retrato(ficha.final,75,colunaA,esquerda);
    }
  }
  const fimEsquerda = y;

  y = inicioColunas;
  titulo('Modo de preparo',xPreparo,colunaB);
  ficha.etapas.forEach((etapa,i) => {
    bloco((i + 1) + '. ' + etapa.titulo,xPreparo,colunaB,12,true,chocolate,3);
    const tempo = [etapa.tempo && 'Tempo: ' + etapa.tempo, etapa.temperatura && 'Temperatura: ' + etapa.temperatura].filter(Boolean).join('  |  ');
    if (tempo) bloco(tempo,xPreparo,colunaB,9,true,tinta,3);
    if (etapa.equipamentos) bloco('Equipamentos: ' + etapa.equipamentos,xPreparo,colunaB,9,false,tinta,3);
    bloco(etapa.instrucoes,xPreparo,colunaB,10,false,tinta,5);
    if (etapa.foto) retrato(etapa.foto,91,colunaB,xPreparo);
    if (etapa.ponto) bloco('Ponto esperado: ' + etapa.ponto,xPreparo,colunaB,9.5,true,tinta,5);
    if (i < ficha.etapas.length - 1) divisoria(xPreparo,colunaB,y + 3);
    y -= 10;
  });
  const fimConteudo = Math.min(fimEsquerda,y);
  // Meça as duas colunas antes de reduzir o conteúdo para a área imprimível.
  const escala = Math.min(1,(alto - baixo)/(alto - fimConteudo));
  pagina.comandos = [
    'q ' + escala.toFixed(8) + ' 0 0 ' + escala.toFixed(8) + ' ' + (esquerda * (1-escala)) + ' ' + (alto * (1-escala)) + ' cm',
    ...pagina.comandos,
    'Q'
  ];
  traco(49);
  linha('FICHA TÉCNICA  /  VERSÃO ' + ficha.versao + '.0', margem, 33, 9);
  const numeroPagina = 'Página 1 de 1';
  linha(numeroPagina, direita - medir(numeroPagina,10,true), 33, 10, true);
  const conteudo = gravar(stream(bytes(pagina.comandos.join('\n'))));
  const imagens = [...pagina.fotos].map(id => '/I' + id + ' ' + id + ' 0 R').join(' ');
  const idPagina = gravar(bytes('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + largura + ' ' + altura + '] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> /XObject << ' + imagens + ' >> >> /Contents ' + conteudo + ' 0 R >>'));
  objetos[0] = bytes('<< /Type /Catalog /Pages 2 0 R >>');
  objetos[1] = bytes('<< /Type /Pages /Count 1 /Kids [' + idPagina + ' 0 R] >>');
  const blocos = [Buffer.from('%PDF-1.4\n%âãÏÓ\n', 'latin1')];
  const posicoes = ['0000000000 65535 f \n'];
  let posicao = blocos[0].length;
  objetos.forEach((objeto, i) => {
    posicoes.push(String(posicao).padStart(10, '0') + ' 00000 n \n');
    const bloco = Buffer.concat([bytes((i + 1) + ' 0 obj\n'), objeto, bytes('\nendobj\n')]);
    blocos.push(bloco);
    posicao += bloco.length;
  });
  blocos.push(bytes('xref\n0 ' + posicoes.length + '\n' + posicoes.join('') + 'trailer\n<< /Size ' + posicoes.length + ' /Root 1 0 R >>\nstartxref\n' + posicao + '\n%%EOF\n'));
  return Buffer.concat(blocos);
}
