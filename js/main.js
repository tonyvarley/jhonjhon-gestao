/* ============================================================
   GESTÃO JHONJHON DUZCORTE — app do dono, separado do site
   público (modelo VoxelLab: catálogo x gestão).
   Login só do barbeiro (papel barbearia no Supabase); a mesma
   lógica do painel que vivia dentro do site: agenda, serviços
   e fotos, fotos do site, dias especiais + relatório do mês.
   Sessão persistida neste aparelho (com renovação automática).
   ============================================================ */
(function () {
  "use strict";
  var CFG = window.JJ_GESTAO.config;
  var SERVICOS = window.JJ_GESTAO.servicos.slice();
  var SECOES = window.JJ_GESTAO.secoes;
  var ADMIN_KEY = "jj_gestao_demo_logado";
  var adminBody = document.getElementById("appContent");
  var telaLogin = document.getElementById("telaLogin");
  var telaApp = document.getElementById("telaApp");

  function $(s, el) { return (el || document).querySelector(s); }
  function $$(s, el) { return Array.prototype.slice.call((el || document).querySelectorAll(s)); }
  function esc(t) {
    return String(t == null ? "" : t).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function preco(v) { return "R$ " + v.toFixed(2).replace(".", ","); }
  function duracaoTexto(min) { return min >= 60 ? (min / 60) + "h" : min + " min"; }
  function servicoPorId(id) { return SERVICOS.filter(function (s) { return s.id === id; })[0]; }
  // Pro cliente só existe serviço ativo; o painel do dono vê todos.
  function servicosAtivos() { return SERVICOS.filter(function (s) { return s.ativo !== false; }); }
  // Foto que o dono subiu no painel (banco/demo) ganha do placeholder.
  function imagemServico(s) { return s.fotoUrl || s.imagem; }
  function secaoPorId(id) { return SECOES.filter(function (s) { return s.id === id; })[0]; }

  var toastTimer;
  function toast(msg) {
    var t = $("#toast");
    t.textContent = msg;
    t.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove("show"); }, 3400);
  }

  // Confirmação antes de ação que libera horário (cancelar/desbloquear).
  function confirmarAcao(opcoes) {
    return new Promise(function (resolve) {
      var modal = $("#confirmModal");
      $("#confirmTitulo").textContent = opcoes.titulo;
      $("#confirmTexto").textContent = opcoes.texto;
      $("#confirmSim").textContent = opcoes.sim;
      modal.hidden = false;
      function fechar(resultado) {
        modal.hidden = true;
        $("#confirmSim").onclick = null;
        $("#confirmVoltar").onclick = null;
        modal.onclick = null;
        resolve(resultado);
      }
      $("#confirmSim").onclick = function () { fechar(true); };
      $("#confirmVoltar").onclick = function () { fechar(false); };
      modal.onclick = function (e) { if (e.target === modal) fechar(false); };
      $("#confirmVoltar").focus();
    });
  }

  /* ---------------- camada de dados ----------------
     Com supabaseUrl/supabaseAnonKey em data.js: agenda real online
     (REST do Supabase, sem SDK). Sem config: demonstração local
     (localStorage, vale só neste navegador). A UI não muda. */
  var DB_KEY = "jj_agendamentos_v1";
  var TOKEN_KEY = "jj_gestao_token";
  var REFRESH_KEY = "jj_gestao_refresh";
  var usandoSupabase = !!(CFG.supabaseUrl && CFG.supabaseAnonKey);
  var SB_URL = (CFG.supabaseUrl || "").replace(/\/$/, "");

  function lerLocal() {
    try { return JSON.parse(localStorage.getItem(DB_KEY)) || []; } catch (e) { return []; }
  }
  function gravarLocal(lista) {
    try { localStorage.setItem(DB_KEY, JSON.stringify(lista)); } catch (e) { /* sem espaço: ignora */ }
  }
  function tokenBarbeiro() {
    try { return localStorage.getItem(TOKEN_KEY); } catch (e) { return null; }
  }
  // status interno do site <-> status no banco
  var STATUS_PARA_BANCO = { agendado: "confirmado", concluido: "concluido", bloqueado: "bloqueio" };
  var STATUS_DO_BANCO = { confirmado: "agendado", concluido: "concluido", bloqueio: "bloqueado" };

  function sbFetch(caminho, opcoes) {
    opcoes = opcoes || {};
    var headers = {
      "apikey": CFG.supabaseAnonKey,
      "Authorization": "Bearer " + (tokenBarbeiro() || CFG.supabaseAnonKey),
      "Content-Type": "application/json"
    };
    if (opcoes.prefer) headers["Prefer"] = opcoes.prefer;
    return fetch(SB_URL + caminho, {
      method: opcoes.method || "GET",
      headers: headers,
      body: opcoes.body ? JSON.stringify(opcoes.body) : undefined
    }).then(function (resp) {
      if (resp.ok) {
        return resp.status === 204 ? null : resp.json().catch(function () { return null; });
      }
      return resp.json().catch(function () { return {}; }).then(function (corpo) {
        var erro = new Error((corpo && (corpo.message || corpo.msg)) || ("Erro " + resp.status));
        erro.status = resp.status;
        erro.codigo = corpo && corpo.code;
        // 23P01 = constraint anti-choque do banco: horário acabou de ser ocupado
        if (resp.status === 409 || erro.codigo === "23P01") erro.conflito = true;
        if (resp.status === 401) { try { localStorage.removeItem(TOKEN_KEY); } catch (e) {} }
        throw erro;
      });
    });
  }
  function linhaParaAgendamento(linha) {
    var inicio = String(linha.hora_inicio).slice(0, 5);
    var fim = String(linha.hora_fim).slice(0, 5);
    return {
      id: linha.id || null,
      servicoId: linha.servico_id || null,
      servicoNome: linha.servico_nome || "",
      preco: linha.preco_cents != null ? linha.preco_cents / 100 : (linha.preco != null ? Number(linha.preco) : 0),
      duracaoMin: linha.duracao_min || (minutosDe(fim) - minutosDe(inicio)),
      dataISO: linha.data,
      hora: inicio,
      clienteNome: linha.cliente_nome || "",
      clienteWhats: linha.cliente_whatsapp || "",
      status: STATUS_DO_BANCO[linha.status] || "agendado"
    };
  }

  function listarAgendamentos() {
    if (!usandoSupabase) return Promise.resolve(lerLocal());
    var desde = isoDe(new Date());
    // Barbeiro logado lê a tabela (com nome/WhatsApp); visitante lê só a
    // view pública de ocupados (sem dados pessoais).
    var caminho = tokenBarbeiro()
      ? "/rest/v1/barbearia_agendamentos?select=*&status=neq.cancelado&data=gte." + desde + "&order=data.asc,hora_inicio.asc"
      : "/rest/v1/barbearia_horarios_ocupados?select=data,hora_inicio,hora_fim,status&data=gte." + desde + "&order=data.asc,hora_inicio.asc";
    return sbFetch(caminho).then(function (linhas) {
      return (linhas || []).map(linhaParaAgendamento);
    });
  }
  function criarAgendamento(ag) {
    if (!usandoSupabase) {
      var lista = lerLocal();
      ag.id = "ag-" + Date.now() + "-" + Math.floor(Math.random() * 9999);
      ag.criadoEm = new Date().toISOString();
      lista.push(ag);
      gravarLocal(lista);
      return Promise.resolve(ag);
    }
    // return=minimal: cliente sem login não tem leitura da tabela,
    // então não pedimos a linha de volta.
    return sbFetch("/rest/v1/barbearia_agendamentos", {
      method: "POST",
      prefer: "return=minimal",
      body: {
        servico_id: ag.servicoId,
        servico_nome: ag.servicoNome,
        preco_cents: Math.round((ag.preco || 0) * 100),
        duracao_min: ag.duracaoMin,
        data: ag.dataISO,
        hora_inicio: ag.hora,
        hora_fim: horaDe(minutosDe(ag.hora) + ag.duracaoMin),
        cliente_nome: ag.clienteNome || "",
        cliente_whatsapp: ag.clienteWhats || "",
        status: STATUS_PARA_BANCO[ag.status] || "confirmado"
      }
    }).then(function () { return ag; });
  }
  function atualizarAgendamento(id, mudancas) {
    if (!usandoSupabase) {
      var lista = lerLocal();
      lista.forEach(function (a) { if (a.id === id) Object.assign(a, mudancas); });
      gravarLocal(lista);
      return Promise.resolve();
    }
    var corpo = {};
    if (mudancas.status) corpo.status = STATUS_PARA_BANCO[mudancas.status] || mudancas.status;
    return sbFetch("/rest/v1/barbearia_agendamentos?id=eq." + encodeURIComponent(id), {
      method: "PATCH", prefer: "return=minimal", body: corpo
    });
  }
  function removerAgendamento(id) {
    if (!usandoSupabase) {
      gravarLocal(lerLocal().filter(function (a) { return a.id !== id; }));
      return Promise.resolve();
    }
    // No banco, cancelar/desbloquear = status 'cancelado' (libera o
    // horário e mantém o histórico). Ninguém apaga linha.
    return sbFetch("/rest/v1/barbearia_agendamentos?id=eq." + encodeURIComponent(id), {
      method: "PATCH", prefer: "return=minimal", body: { status: "cancelado" }
    });
  }
  // Login do barbeiro no Supabase Auth (e-mail + senha).
  function loginSupabase(email, senha) {
    return fetch(SB_URL + "/auth/v1/token?grant_type=password", {
      method: "POST",
      headers: { "apikey": CFG.supabaseAnonKey, "Content-Type": "application/json" },
      body: JSON.stringify({ email: email, password: senha })
    }).then(function (resp) {
      return resp.json().catch(function () { return {}; }).then(function (corpo) {
        if (!resp.ok || !corpo.access_token) throw new Error("E-mail ou senha não conferem.");
        try { localStorage.setItem(TOKEN_KEY, corpo.access_token);
        if (corpo.refresh_token) { try { localStorage.setItem(REFRESH_KEY, corpo.refresh_token); } catch (e) {} }; } catch (e) {}
        return true;
      });
    });
  }

  /* ---------------- serviços: banco, demo e foto ----------------
     No Supabase, os serviços vêm de barbearia_servicos (o dono edita
     preço/duração/foto/ativo no painel e o site acompanha). Sem
     banco, valem os de data.js + edições de demonstração guardadas
     neste navegador. Se a busca falhar, o site usa os locais. */
  var SERVICOS_KEY = "jj_servicos_v1";
  function lerOverridesDemo() {
    try { return JSON.parse(localStorage.getItem(SERVICOS_KEY)) || {}; } catch (e) { return {}; }
  }
  function aplicarOverridesDemo() {
    var ov = lerOverridesDemo();
    SERVICOS.forEach(function (s) {
      var o = ov[s.id];
      if (!o) return;
      if (o.preco != null) s.preco = o.preco;
      if (o.duracaoMin != null) s.duracaoMin = o.duracaoMin;
      if (o.ativo != null) s.ativo = o.ativo;
      if (o.fotoUrl) s.fotoUrl = o.fotoUrl;
    });
  }
  function linhaParaServico(linha) {
    var local = window.JJ_GESTAO.servicos.filter(function (s) { return s.id === linha.id; })[0] || {};
    return {
      id: linha.id,
      nome: linha.nome,
      secao: linha.secao,
      preco: (linha.preco_cents || 0) / 100,
      duracaoMin: linha.duracao_min,
      descricao: linha.descricao || local.descricao || "",
      destaques: Array.isArray(linha.destaques) && linha.destaques.length
        ? linha.destaques : (local.destaques || []),
      cores: { clara: linha.cor_clara || "#F7E3B0", forte: linha.cor_forte || "#F5B301" },
      imagem: local.imagem || ("assets/" + linha.id + ".jpg"),
      imagemTamanho: local.imagemTamanho || "900 × 1100",
      fotoUrl: linha.foto_url || null,
      ativo: linha.ativo !== false,
      ordem: linha.ordem || 0
    };
  }
  function carregarServicos() {
    if (!usandoSupabase) { aplicarOverridesDemo(); return Promise.resolve(false); }
    return sbFetch("/rest/v1/barbearia_servicos?select=*&order=ordem.asc")
      .then(function (linhas) {
        if (!linhas || !linhas.length) return false;
        SERVICOS = linhas.map(linhaParaServico);
        return true;
      })
      .catch(function () { return false; }); // sem internet: fica o local
  }
  // Confere se o login atual é mesmo o do dono (papel barbearia).
  // Login válido mas de outra pessoa (ex.: o da VoxelLab) NÃO vê agenda.
  function verificarPapelBarbearia() {
    if (!usandoSupabase) return Promise.resolve(true);
    return sbFetch("/rest/v1/rpc/tem_papel", {
      method: "POST", body: { p_papel: "barbearia" }
    }).then(function (r) { return r === true; });
  }
  function subirFotoServico(servicoId, arquivo) {
    var ext = (arquivo.name.split(".").pop() || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "") || "jpg";
    var caminho = servicoId + "-" + Date.now() + "." + ext;
    return fetch(SB_URL + "/storage/v1/object/barbearia-fotos/" + caminho, {
      method: "POST",
      headers: {
        "apikey": CFG.supabaseAnonKey,
        "Authorization": "Bearer " + (tokenBarbeiro() || CFG.supabaseAnonKey),
        "Content-Type": arquivo.type || "image/jpeg",
        "x-upsert": "true"
      },
      body: arquivo
    }).then(function (resp) {
      if (!resp.ok) {
        return resp.json().catch(function () { return {}; }).then(function (corpo) {
          throw new Error((corpo && (corpo.message || corpo.error)) ||
            "O banco recusou a foto (confere se é JPG/PNG/WebP de até 5 MB).");
        });
      }
      return SB_URL + "/storage/v1/object/public/barbearia-fotos/" + caminho;
    });
  }
  // Salva preço/duração/ativo (e foto, se trocou) de um serviço.
  // dados: {preco, duracaoMin, ativo, fotoUrl?} — fotoUrl já subida.
  function salvarServico(id, dados) {
    if (!usandoSupabase) {
      var ov = lerOverridesDemo();
      ov[id] = Object.assign({}, ov[id], dados);
      try { localStorage.setItem(SERVICOS_KEY, JSON.stringify(ov)); }
      catch (e) { return Promise.reject(new Error("Sem espaço neste navegador pra guardar a foto da demonstração. Tenta uma foto menor.")); }
      var s = servicoPorId(id);
      if (s) Object.assign(s, dados);
      return Promise.resolve();
    }
    var corpo = {
      preco_cents: Math.round(dados.preco * 100),
      duracao_min: dados.duracaoMin,
      ativo: dados.ativo
    };
    if (dados.fotoUrl) corpo.foto_url = dados.fotoUrl;
    // return=representation: se a trava barrar (login sem papel),
    // volta lista vazia e a gente avisa em vez de fingir que salvou.
    return sbFetch("/rest/v1/barbearia_servicos?id=eq." + encodeURIComponent(id), {
      method: "PATCH", prefer: "return=representation", body: corpo
    }).then(function (linhas) {
      if (!linhas || !linhas.length) {
        throw new Error("Esse login não tem permissão pra editar os serviços da barbearia.");
      }
      var s2 = servicoPorId(id);
      if (s2) Object.assign(s2, dados);
    });
  }
  // Foto da demonstração: comprime no navegador pra caber no
  // localStorage. Se não der pra comprimir, usa o arquivo como veio.
  function fotoParaDemo(arquivo) {
    return new Promise(function (resolve, reject) {
      var leitor = new FileReader();
      leitor.onerror = function () { reject(new Error("Não consegui ler essa foto.")); };
      leitor.onload = function () {
        var dataUrl = leitor.result;
        try {
          var img = new Image();
          var resolvido = false;
          function terminar(valor) { if (!resolvido) { resolvido = true; resolve(valor); } }
          setTimeout(function () { terminar(dataUrl); }, 2500); // nunca trava o salvar
          img.onerror = function () { terminar(dataUrl); };
          img.onload = function () {
            try {
              var max = 900;
              var escala = Math.min(1, max / Math.max(img.width, img.height));
              var canvas = document.createElement("canvas");
              canvas.width = Math.round(img.width * escala);
              canvas.height = Math.round(img.height * escala);
              canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
              terminar(canvas.toDataURL("image/jpeg", 0.82));
            } catch (e) { terminar(dataUrl); }
          };
          img.src = dataUrl;
        } catch (e) { resolve(dataUrl); }
      };
      leitor.readAsDataURL(arquivo);
    });
  }


  /* ---------------- fotos do site (capas + foto do barbeiro) ----------------
     As capas das 3 seções e a foto da seção "O barbeiro" o dono troca
     no painel, igual às fotos dos serviços. No banco moram em
     barbearia_fotos_site (chave -> foto_url); sem foto lá, vale o
     arquivo de assets/ ou o espaço reservado elegante. */
  var FOTOS_SITE_DEFS = [
    { chave: "capa-na-regua", nome: "Capa — Na Régua", arquivo: "assets/secao-na-regua.jpg", tamanho: "1200 × 900" },
    { chave: "capa-cor-e-estilo", nome: "Capa — Cor & Estilo", arquivo: "assets/secao-cor-e-estilo.jpg", tamanho: "1200 × 900" },
    { chave: "capa-acabamento", nome: "Capa — Acabamento", arquivo: "assets/secao-acabamento.jpg", tamanho: "1200 × 900" },
    { chave: "foto-barbeiro", nome: "Sua foto (seção O barbeiro)", arquivo: "assets/jhonjhon.jpg", tamanho: "900 × 1100" }
  ];
  var FOTOS_SITE = {}; // { chave: fotoUrl }
  var FOTOS_SITE_KEY = "jj_fotos_site_v1";
  function lerFotosSiteDemo() {
    try { return JSON.parse(localStorage.getItem(FOTOS_SITE_KEY)) || {}; } catch (e) { return {}; }
  }
  function carregarFotosSite() {
    if (!usandoSupabase) { FOTOS_SITE = lerFotosSiteDemo(); return Promise.resolve(FOTOS_SITE); }
    return sbFetch("/rest/v1/barbearia_fotos_site?select=chave,foto_url")
      .then(function (linhas) {
        FOTOS_SITE = {};
        (linhas || []).forEach(function (l) { if (l.foto_url) FOTOS_SITE[l.chave] = l.foto_url; });
        return FOTOS_SITE;
      })
      .catch(function () { return FOTOS_SITE; }); // SQL ainda não rodado/sem internet: fica o atual
  }
  function imagemCapa(secao) { return FOTOS_SITE["capa-" + secao.id] || secao.capa; }
  // fotoUrl: string (salvar/trocar) ou null (remover, volta ao reservado)
  function salvarFotoSite(chave, fotoUrl) {
    if (!usandoSupabase) {
      var mapa = lerFotosSiteDemo();
      if (fotoUrl) mapa[chave] = fotoUrl; else delete mapa[chave];
      try { localStorage.setItem(FOTOS_SITE_KEY, JSON.stringify(mapa)); }
      catch (e) { return Promise.reject(new Error("Sem espaço neste navegador pra guardar a foto da demonstração. Tenta uma foto menor.")); }
      FOTOS_SITE = mapa;
      return Promise.resolve();
    }
    if (!fotoUrl) {
      return sbFetch("/rest/v1/barbearia_fotos_site?chave=eq." + encodeURIComponent(chave), {
        method: "DELETE", prefer: "return=representation"
      }).then(function (linhas) {
        if (!linhas || !linhas.length) throw new Error("Esse login não tem permissão pra mexer nas fotos do site.");
        delete FOTOS_SITE[chave];
      });
    }
    return sbFetch("/rest/v1/barbearia_fotos_site?on_conflict=chave", {
      method: "POST",
      prefer: "resolution=merge-duplicates,return=representation",
      body: { chave: chave, foto_url: fotoUrl, atualizado_em: new Date().toISOString() }
    }).then(function (linhas) {
      if (!linhas || !linhas.length) throw new Error("Esse login não tem permissão pra mexer nas fotos do site.");
      FOTOS_SITE[chave] = fotoUrl;
    });
  }

  /* ---------------- dias especiais (domingo liberado / folga) ----------------
     Domingo é fechado por padrão. Se o dono liberar um domingo no
     painel, ele aparece pro cliente com a grade de sábado. Se ele
     fechar um dia normal (folga/feriado), o dia sai da agenda.
     Exceções moram em barbearia_dias_especiais (banco) ou, no modo
     demonstração, neste navegador. Se a leitura falhar (ex.: SQL da
     atualização ainda não rodado), vale o comportamento de sempre:
     domingo fechado, resto aberto. */
  var DIAS_ESPECIAIS_KEY = "jj_dias_especiais_v1";
  var DIAS_ESPECIAIS = {}; // { "2026-12-20": true|false }
  function lerDiasEspeciaisDemo() {
    try { return JSON.parse(localStorage.getItem(DIAS_ESPECIAIS_KEY)) || {}; } catch (e) { return {}; }
  }
  function carregarDiasEspeciais() {
    if (!usandoSupabase) { DIAS_ESPECIAIS = lerDiasEspeciaisDemo(); return Promise.resolve(DIAS_ESPECIAIS); }
    return sbFetch("/rest/v1/barbearia_dias_especiais?select=data,aberto&data=gte." + isoDe(new Date()) + "&order=data.asc")
      .then(function (linhas) {
        DIAS_ESPECIAIS = {};
        (linhas || []).forEach(function (l) { DIAS_ESPECIAIS[l.data] = l.aberto === true; });
        return DIAS_ESPECIAIS;
      })
      .catch(function () { DIAS_ESPECIAIS = {}; return DIAS_ESPECIAIS; });
  }
  // Estado de um dia: exceção do dono manda; sem exceção, domingo
  // fechado e os outros dias abertos.
  function estadoDia(iso) {
    var domingo = dataDeIso(iso).getDay() === 0;
    var temExcecao = Object.prototype.hasOwnProperty.call(DIAS_ESPECIAIS, iso);
    var aberto = temExcecao ? DIAS_ESPECIAIS[iso] === true : !domingo;
    return { aberto: aberto, excecao: temExcecao, domingo: domingo };
  }
  // aberto: true (liberar) | false (fechar/folga) | null (voltar ao normal)
  function salvarDiaEspecial(iso, aberto) {
    if (!usandoSupabase) {
      var mapa = lerDiasEspeciaisDemo();
      if (aberto === null) delete mapa[iso]; else mapa[iso] = aberto;
      try { localStorage.setItem(DIAS_ESPECIAIS_KEY, JSON.stringify(mapa)); }
      catch (e) { return Promise.reject(new Error("Sem espaço neste navegador pra salvar a demonstração.")); }
      DIAS_ESPECIAIS = mapa;
      return Promise.resolve();
    }
    if (aberto === null) {
      return sbFetch("/rest/v1/barbearia_dias_especiais?data=eq." + encodeURIComponent(iso), {
        method: "DELETE", prefer: "return=representation"
      }).then(function (linhas) {
        if (!linhas || !linhas.length) throw new Error("Esse login não tem permissão pra mexer nos dias da barbearia.");
        delete DIAS_ESPECIAIS[iso];
      });
    }
    // Upsert: cria ou troca a exceção daquela data. return=representation
    // pra não fingir que salvou se a trava barrar.
    return sbFetch("/rest/v1/barbearia_dias_especiais?on_conflict=data", {
      method: "POST",
      prefer: "resolution=merge-duplicates,return=representation",
      body: { data: iso, aberto: aberto }
    }).then(function (linhas) {
      if (!linhas || !linhas.length) throw new Error("Esse login não tem permissão pra mexer nos dias da barbearia.");
      DIAS_ESPECIAIS[iso] = aberto;
    });
  }

  /* ---------------- datas e horários ---------------- */
  function isoDe(data) {
    var m = String(data.getMonth() + 1).padStart(2, "0");
    var d = String(data.getDate()).padStart(2, "0");
    return data.getFullYear() + "-" + m + "-" + d;
  }
  function dataDeIso(iso) {
    var p = iso.split("-");
    return new Date(+p[0], +p[1] - 1, +p[2]);
  }
  function dataBonita(iso) {
    return dataDeIso(iso).toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" });
  }
  function minutosDe(hora) { var p = hora.split(":"); return +p[0] * 60 + +p[1]; }
  function horaDe(min) {
    return String(Math.floor(min / 60)).padStart(2, "0") + ":" + String(min % 60).padStart(2, "0");
  }
  function proximosDias() {
    var dias = [], hoje = new Date();
    for (var i = 0; i < CFG.diasParaAgendar; i++) {
      var d = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() + i);
      var iso = isoDe(d), est = estadoDia(iso);
      dias.push({ data: d, iso: iso, fechado: !est.aberto, domingo: est.domingo, excecao: est.excecao });
    }
    return dias;
  }
  // Blocos do dia: semana x sábado. Domingo liberado usa a grade de
  // sábado; dia fechado (domingo normal ou folga) não tem horário.
  function blocosDoDia(iso) {
    if (!estadoDia(iso).aberto) return [];
    var diaSemana = dataDeIso(iso).getDay();
    return (diaSemana === 6 || diaSemana === 0) ? CFG.horario.blocos.sabado : CFG.horario.blocos.semana;
  }
  // Horários possíveis p/ um serviço num dia, já marcando ocupados e passados.
  // O serviço precisa caber inteiro num bloco: não atravessa o almoço
  // (semana 12:00–14:00, sábado 12:30–14:00) nem passa das 19:00.
  function horariosDoDia(iso, duracaoMin, agendamentos) {
    var ocupados = agendamentos.filter(function (a) { return a.dataISO === iso; });
    var agora = new Date();
    var ehHoje = iso === isoDe(agora);
    var agoraMin = agora.getHours() * 60 + agora.getMinutes();
    var lista = [];
    blocosDoDia(iso).forEach(function (bloco) {
      var inicio = minutosDe(bloco.inicio);
      var ultimo = minutosDe(bloco.fim) - duracaoMin;
      for (var t = inicio; t <= ultimo; t += CFG.intervaloMin) {
        var livre = true;
        ocupados.forEach(function (a) {
          var aIni = minutosDe(a.hora), aFim = aIni + (a.duracaoMin || 30);
          if (t < aFim && t + duracaoMin > aIni) livre = false;
        });
        if (ehHoje && t <= agoraMin) livre = false;
        lista.push({ hora: horaDe(t), livre: livre });
      }
    });
    return lista;
  }

  // Na gestão não há vitrine pública: salvar foto/preço não redesenha
  // página nenhuma aqui — o site público lê do banco ao abrir.
  function renderVitrine() {}
  function aplicarFotoBarbeiro() {}

  // Relatório: agendamentos de um mês inteiro (AAAA-MM), sem cancelados.
  function listarAgendamentosMes(anoMes) {
    var p = anoMes.split("-");
    var ini = anoMes + "-01";
    var fimMes = isoDe(new Date(+p[0], +p[1], 1)); // 1º dia do mês seguinte
    if (!usandoSupabase) {
      return Promise.resolve(lerLocal().filter(function (a) {
        return a.dataISO >= ini && a.dataISO < fimMes;
      }));
    }
    return sbFetch("/rest/v1/barbearia_agendamentos?select=*&status=neq.cancelado" +
      "&data=gte." + ini + "&data=lt." + fimMes + "&order=data.asc,hora_inicio.asc")
      .then(function (linhas) { return (linhas || []).map(linhaParaAgendamento); });
  }
  // Sessão persistida: renova o token com o refresh_token quando vence.
  function renovarSessao() {
    var refresh = null;
    try { refresh = localStorage.getItem(REFRESH_KEY); } catch (e) {}
    if (!usandoSupabase || !refresh) return Promise.resolve(false);
    return fetch(SB_URL + "/auth/v1/token?grant_type=refresh_token", {
      method: "POST",
      headers: { "apikey": CFG.supabaseAnonKey, "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: refresh })
    }).then(function (resp) {
      return resp.json().catch(function () { return {}; }).then(function (corpo) {
        if (!resp.ok || !corpo.access_token) return false;
        try {
          localStorage.setItem(TOKEN_KEY, corpo.access_token);
          if (corpo.refresh_token) localStorage.setItem(REFRESH_KEY, corpo.refresh_token);
        } catch (e) {}
        return true;
      });
    }).catch(function () { return false; });
  }
  function limparSessao() {
    try {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(REFRESH_KEY);
      sessionStorage.removeItem(ADMIN_KEY);
    } catch (e) {}
  }


  function renderLogin(aviso) {
    telaLogin.innerHTML =
      '<img class="login-logo" src="assets/logo.jpg" alt="JHON JHON BARBEIRO" width="120" height="120">' +
      '<p class="eyebrow">Gestão da barbearia</p>' +
      '<h2 class="panel-title">E aí, <em>Jhon Jhon</em></h2>' +
      '<div class="campo"><label for="admUsuario">' + (usandoSupabase ? "E-mail" : "Usuário") + '</label>' +
        '<input id="admUsuario" type="' + (usandoSupabase ? "email" : "text") + '" autocomplete="username" placeholder="' +
        (usandoSupabase ? "jhonjhon@barbeiro.com" : "jhonjhon") + '"></div>' +
      '<div class="campo"><label for="admSenha">Senha</label>' +
        '<input id="admSenha" type="password" autocomplete="current-password" placeholder="••••">' +
        '<p class="erro" id="admErro"></p></div>' +
      '<button type="button" class="btn btn-gold btn-big" id="admEntrar" style="width:100%">Entrar na gestão</button>' +
      (aviso ? '<p class="erro">' + esc(aviso) + "</p>" : "") +
      (usandoSupabase
        ? '<p class="demo-aviso">Agenda online ligada: os agendamentos dos clientes aparecem aqui, de qualquer aparelho. Só o login do dono da barbearia abre esta área.</p>'
        : '<p class="demo-aviso">Acesso de demonstração neste aparelho. Quando a agenda online for ligada, o login passa a ser o oficial do Jhon Jhon.</p>');
    function tentar() {
      var u = $("#admUsuario").value.trim();
      var senha = $("#admSenha").value;
      if (usandoSupabase) {
        $("#admErro").textContent = "Entrando…";
        loginSupabase(u, senha)
          .then(verificarPapelBarbearia)
          .then(function (ok) {
            if (ok) { entrarNoApp(); return; }
            try { localStorage.removeItem(TOKEN_KEY); } catch (e) {}
            $("#admErro").textContent = "Login certo, mas esse usuário não é o dono da barbearia. A agenda só abre pro login dele.";
          })
          .catch(function (e) {
          $("#admErro").textContent = e.message || "Não consegui entrar. Tenta de novo.";
        });
        return;
      }
      if (u.toLowerCase() === CFG.loginDemo.usuario && senha === CFG.loginDemo.senha) {
        sessionStorage.setItem(ADMIN_KEY, "1");
        entrarNoApp();
      } else {
        $("#admErro").textContent = "Usuário ou senha não conferem.";
      }
    }
    $("#admEntrar").addEventListener("click", tentar);
    $("#admSenha").addEventListener("keydown", function (e) { if (e.key === "Enter") tentar(); });
  }

  function erroAgenda() { toast("Não consegui salvar. Confere a internet e tenta de novo."); }
  function adminTabsHtml(ativa) {
    return '<div class="admin-tabs" role="tablist" aria-label="Gestão da barbearia">' +
      '<button type="button" role="tab" data-admin-tab="agenda" class="' +
        (ativa === "agenda" ? "active" : "") + '">Agenda</button>' +
      '<button type="button" role="tab" data-admin-tab="servicos" class="' +
        (ativa === "servicos" ? "active" : "") + '">Serviços e fotos</button>' +
      '<button type="button" role="tab" data-admin-tab="fotos-site" class="' +
        (ativa === "fotos-site" ? "active" : "") + '">Fotos do site</button>' +
      '<button type="button" role="tab" data-admin-tab="dias" class="' +
        (ativa === "dias" ? "active" : "") + '">Dias especiais</button>' +
      '<button type="button" role="tab" data-admin-tab="relatorio" class="' +
        (ativa === "relatorio" ? "active" : "") + '">Relatório</button></div>';
  }
  function ligarAdminTabs() {
    $$("[data-admin-tab]", adminBody).forEach(function (b) {
      b.addEventListener("click", function () {
        var aba = b.getAttribute("data-admin-tab");
        if (aba === "servicos") renderServicosAdmin();
        else if (aba === "fotos-site") renderFotosSiteAdmin();
        else if (aba === "dias") renderDiasAdmin();
        else if (aba === "relatorio") renderRelatorio();
        else renderAgenda();
      });
    });
    var sair = $("#admSair");
    if (sair) sair.addEventListener("click", function () {
      limparSessao();
      mostrarLogin();
      toast("Você saiu da gestão. Até já ✂");
    });
  }
  function renderServicosAdmin() {
    adminBody.innerHTML = '<p style="color:var(--muted-claro)">Carregando serviços…</p>';
    // Logado, a busca traz também os desativados (pra reativar).
    carregarServicos().then(function () {
      var itens = SERVICOS.map(function (s) {
        return '<div class="servico-edit" data-edit="' + s.id + '">' +
          '<div class="servico-edit-foto"><img src="' + imagemServico(s) + '" alt="Foto de ' +
            esc(s.nome) + '" width="120" height="140">' +
            '<label class="mini-btn foto-btn">Trocar foto' +
              '<input type="file" accept="image/jpeg,image/png,image/webp" data-foto="' + s.id + '" hidden>' +
            "</label></div>" +
          '<div class="servico-edit-campos">' +
            "<h3>" + esc(s.nome) + "</h3>" +
            '<div class="servico-edit-linha">' +
              '<label>Preço (R$)<input type="number" min="0" step="0.50" inputmode="decimal" ' +
                'data-preco="' + s.id + '" value="' + s.preco.toFixed(2) + '"></label>' +
              '<label>Duração (min)<input type="number" min="5" max="240" step="5" inputmode="numeric" ' +
                'data-duracao="' + s.id + '" value="' + s.duracaoMin + '"></label>' +
              '<label class="ativo-check"><input type="checkbox" data-ativo="' + s.id + '"' +
                (s.ativo !== false ? " checked" : "") + "> Aparece no site</label>" +
            "</div>" +
            '<div class="servico-edit-acoes">' +
              '<button type="button" class="btn btn-gold btn-small" data-salvar-servico="' + s.id + '">Salvar</button>' +
              '<span class="servico-feedback" data-feedback="' + s.id + '" role="status"></span>' +
            "</div>" +
          "</div></div>";
      }).join("");

      adminBody.innerHTML =
        '<div class="admin-head"><div><p class="eyebrow">Gestão</p>' +
        '<h2 class="panel-title" style="margin-bottom:0">Serviços <em>e fotos</em></h2></div>' +
        '<button type="button" class="mini-btn" id="admSair">Sair</button></div>' +
        adminTabsHtml("servicos") +
        '<p class="servicos-ajuda">Muda o preço, o tempo ou a foto e toca em Salvar — o site atualiza na hora. ' +
        "Desmarcar “Aparece no site” esconde o serviço dos clientes sem apagar nada.</p>" +
        itens +
        (usandoSupabase
          ? '<p class="demo-aviso">Salvando direto no banco: vale pra todo mundo que abrir o site.</p>'
          : '<p class="demo-aviso">Modo demonstração: as mudanças ficam salvas só neste navegador, pra testar. ' +
            "Com o banco ligado, salvam de verdade e a foto vai pra pasta da barbearia.</p>");
      ligarAdminTabs();
      // Prévia da foto escolhida, antes de salvar.
      $$("[data-foto]", adminBody).forEach(function (input) {
        input.addEventListener("change", function () {
          var arquivo = input.files && input.files[0];
          if (!arquivo) return;
          var img = input.closest(".servico-edit").querySelector(".servico-edit-foto img");
          try { img.src = URL.createObjectURL(arquivo); }
          catch (e) { fotoParaDemo(arquivo).then(function (u) { img.src = u; }); }
          var fb = $('[data-feedback="' + input.getAttribute("data-foto") + '"]', adminBody);
          if (fb) fb.textContent = "Foto nova escolhida — toca em Salvar pra valer.";
        });
      });
      $$("[data-salvar-servico]", adminBody).forEach(function (btn) {
        btn.addEventListener("click", function () {
          var id = btn.getAttribute("data-salvar-servico");
          var fb = $('[data-feedback="' + id + '"]', adminBody);
          var precoNovo = parseFloat(String($('[data-preco="' + id + '"]', adminBody).value).replace(",", "."));
          var duracaoNova = parseInt($('[data-duracao="' + id + '"]', adminBody).value, 10);
          var ativoNovo = $('[data-ativo="' + id + '"]', adminBody).checked;
          var arquivoFoto = $('[data-foto="' + id + '"]', adminBody).files[0];
          if (!(precoNovo >= 0) || !(duracaoNova >= 5 && duracaoNova <= 240)) {
            fb.textContent = "Confere o preço e a duração (5 a 240 min).";
            return;
          }
          btn.disabled = true;
          fb.textContent = arquivoFoto ? "Enviando a foto…" : "Salvando…";
          var dados = { preco: precoNovo, duracaoMin: duracaoNova, ativo: ativoNovo };
          var promessaFoto = Promise.resolve(null);
          if (arquivoFoto) {
            promessaFoto = usandoSupabase
              ? subirFotoServico(id, arquivoFoto)
              : fotoParaDemo(arquivoFoto);
          }
          promessaFoto.then(function (fotoUrl) {
            if (fotoUrl) dados.fotoUrl = fotoUrl;
            return salvarServico(id, dados);
          }).then(function () {
            btn.disabled = false;
            fb.textContent = "Salvo ✓ Já tá valendo no site.";
            renderVitrine();
            toast("Serviço atualizado ✂");
          }).catch(function (e) {
            btn.disabled = false;
            fb.textContent = (e && e.message) || "Não consegui salvar. Tenta de novo.";
          });
        });
      });
    });
  }

  // Aba separada: capas das seções + foto do barbeiro (não mistura
  // com os cortes da aba Serviços e fotos).
  function renderFotosSiteAdmin() {
    adminBody.innerHTML = '<p style="color:var(--muted-claro)">Carregando as fotos do site…</p>';
    carregarFotosSite().then(function () {

      var itens =
        FOTOS_SITE_DEFS.map(function (f) {
          var atual = FOTOS_SITE[f.chave];
          return '<div class="servico-edit" data-foto-site-item="' + f.chave + '">' +
            '<div class="servico-edit-foto">' +
              (atual
                ? '<img src="' + esc(atual) + '" alt="' + esc(f.nome) + '" width="120" height="140">'
                : '<div class="foto-site-vazia">Sem foto<br>ainda</div>') +
              '<label class="mini-btn foto-btn">Trocar foto' +
                '<input type="file" accept="image/jpeg,image/png,image/webp" data-foto-site="' + f.chave + '" hidden>' +
              "</label></div>" +
            '<div class="servico-edit-campos"><h3>' + esc(f.nome) + "</h3>" +
              '<p class="foto-site-dica">Tamanho ideal: ' + esc(f.tamanho) + " px</p>" +
              '<div class="servico-edit-acoes">' +
                '<button type="button" class="btn btn-gold btn-small" data-salvar-foto-site="' + f.chave + '">Salvar</button>' +
                (atual ? '<button type="button" class="mini-btn perigo" data-remover-foto-site="' + f.chave + '">Remover foto</button>' : "") +
                '<span class="servico-feedback" data-feedback-foto-site="' + f.chave + '" role="status"></span>' +
              "</div></div></div>";
        }).join("");
      adminBody.innerHTML =
        '<div class="admin-head"><div><p class="eyebrow">Gestão</p>' +
        '<h2 class="panel-title" style="margin-bottom:0">Fotos <em>do site</em></h2></div>' +
        '<button type="button" class="mini-btn" id="admSair">Sair</button></div>' +
        adminTabsHtml("fotos-site") +
        '<p class="servicos-ajuda">As capas das seções e a sua foto: escolhe a foto e toca em Salvar — ' +
        "o site atualiza na hora, sem mexer em arquivo nenhum.</p>" +
        itens +
        (usandoSupabase
          ? '<p class="demo-aviso">Salvando direto no banco: vale pra todo mundo que abrir o site.</p>'
          : '<p class="demo-aviso">Modo demonstração: as mudanças ficam salvas só neste navegador, pra testar. ' +
            "Com o banco ligado, salvam de verdade e a foto vai pra pasta da barbearia.</p>");
      ligarAdminTabs();
      // Fotos do site: prévia, salvar (upload + upsert) e remover.
      $$("[data-foto-site]", adminBody).forEach(function (input) {
        input.addEventListener("change", function () {
          var arquivo = input.files && input.files[0];
          if (!arquivo) return;
          var caixa = input.closest(".servico-edit").querySelector(".servico-edit-foto");
          var img = caixa.querySelector("img");
          if (!img) {
            caixa.querySelector(".foto-site-vazia").outerHTML =
              '<img alt="Prévia da foto" width="120" height="140">';
            img = caixa.querySelector("img");
          }
          try { img.src = URL.createObjectURL(arquivo); }
          catch (e) { fotoParaDemo(arquivo).then(function (u) { img.src = u; }); }
          var fb = $('[data-feedback-foto-site="' + input.getAttribute("data-foto-site") + '"]', adminBody);
          if (fb) fb.textContent = "Foto nova escolhida — toca em Salvar pra valer.";
        });
      });
      $$("[data-salvar-foto-site]", adminBody).forEach(function (btn) {
        btn.addEventListener("click", function () {
          var chave = btn.getAttribute("data-salvar-foto-site");
          var fb = $('[data-feedback-foto-site="' + chave + '"]', adminBody);
          var arquivo = $('[data-foto-site="' + chave + '"]', adminBody).files[0];
          if (!arquivo) { fb.textContent = "Escolhe uma foto primeiro, em Trocar foto."; return; }
          btn.disabled = true;
          fb.textContent = "Enviando a foto…";
          (usandoSupabase ? subirFotoServico("site-" + chave, arquivo) : fotoParaDemo(arquivo))
            .then(function (fotoUrl) { return salvarFotoSite(chave, fotoUrl); })
            .then(function () {
              btn.disabled = false;
              fb.textContent = "Salvo ✓ Já tá valendo no site.";
              renderVitrine(); aplicarFotoBarbeiro();
              toast("Foto do site atualizada ✂");
              renderFotosSiteAdmin();
            })
            .catch(function (e) {
              btn.disabled = false;
              fb.textContent = (e && e.message) || "Não consegui salvar. Tenta de novo.";
            });
        });
      });
      $$("[data-remover-foto-site]", adminBody).forEach(function (btn) {
        btn.addEventListener("click", function () {
          var chave = btn.getAttribute("data-remover-foto-site");
          var fb = $('[data-feedback-foto-site="' + chave + '"]', adminBody);
          btn.disabled = true;
          salvarFotoSite(chave, null).then(function () {
            renderVitrine(); aplicarFotoBarbeiro();
            toast("Foto removida — voltou o espaço reservado.");
            renderFotosSiteAdmin();
          }).catch(function (e) {
            btn.disabled = false;
            if (fb) fb.textContent = (e && e.message) || "Não consegui remover. Tenta de novo.";
          });
        });
      });

    });
  }
  // Dias especiais: liberar um domingo ou fechar um dia (folga).
  function renderDiasAdmin() {
    adminBody.innerHTML = '<p style="color:var(--muted-claro)">Carregando os dias…</p>';
    carregarDiasEspeciais().then(function () {
      var itens = proximosDias().map(function (d) {
        var estado, tagClasse, botao;
        if (d.excecao && d.domingo && !d.fechado) {
          estado = "Domingo liberado ✂"; tagClasse = "status-agendado";
          botao = '<button type="button" class="mini-btn" data-dia-normal="' + d.iso + '">Voltar ao normal</button>';
        } else if (d.excecao && d.fechado) {
          estado = "Fechado (folga)"; tagClasse = "status-bloqueado";
          botao = '<button type="button" class="mini-btn" data-dia-normal="' + d.iso + '">Voltar ao normal</button>';
        } else if (d.domingo) {
          estado = "Domingo fechado"; tagClasse = "status-bloqueado";
          botao = '<button type="button" class="mini-btn" data-dia-abrir="' + d.iso + '">Liberar domingo</button>';
        } else {
          estado = "Aberto normal"; tagClasse = "status-concluido";
          botao = '<button type="button" class="mini-btn perigo" data-dia-fechar="' + d.iso + '">Fechar neste dia</button>';
        }
        return '<div class="agenda-item dia-especial-item">' +
          '<span class="agenda-info"><strong style="text-transform:capitalize">' + esc(dataBonita(d.iso)) + "</strong>" +
          "<span>" + (d.domingo && !d.fechado ? "Grade de sábado: 9h–12h30 e 14h–19h" : estado) + "</span></span>" +
          '<span class="status-tag ' + tagClasse + '">' + estado + "</span>" +
          '<span class="agenda-acoes">' + botao + "</span></div>";
      }).join("");
      adminBody.innerHTML =
        '<div class="admin-head"><div><p class="eyebrow">Gestão</p>' +
        '<h2 class="panel-title" style="margin-bottom:0">Dias <em>especiais</em></h2></div>' +
        '<button type="button" class="mini-btn" id="admSair">Sair</button></div>' +
        adminTabsHtml("dias") +
        '<p class="servicos-ajuda">Quer atender num domingo? Toca em <strong>Liberar domingo</strong> e ele ' +
        "aparece pros clientes com o horário de sábado. Precisa de folga num dia normal? " +
        "<strong>Fechar neste dia</strong> tira ele da agenda. <strong>Voltar ao normal</strong> desfaz.</p>" +
        itens +
        (usandoSupabase
          ? '<p class="demo-aviso">Vale na hora pra todo mundo que abrir o site.</p>'
          : '<p class="demo-aviso">Modo demonstração: fica salvo só neste navegador, pra testar.</p>');
      ligarAdminTabs();
      function alternar(iso, aberto, msg) {
        salvarDiaEspecial(iso, aberto).then(function () {
          toast(msg);
          renderDiasAdmin();
        }).catch(function (e) {
          toast((e && e.message) || "Não consegui salvar. Confere a internet e tenta de novo.");
        });
      }
      $$("[data-dia-abrir]", adminBody).forEach(function (b) {
        b.addEventListener("click", function () {
          alternar(b.getAttribute("data-dia-abrir"), true, "Domingo liberado! Já aparece pros clientes ✂");
        });
      });
      $$("[data-dia-fechar]", adminBody).forEach(function (b) {
        b.addEventListener("click", function () {
          alternar(b.getAttribute("data-dia-fechar"), false, "Dia fechado na agenda.");
        });
      });
      $$("[data-dia-normal]", adminBody).forEach(function (b) {
        b.addEventListener("click", function () {
          alternar(b.getAttribute("data-dia-normal"), null, "Voltou ao normal.");
        });
      });
    });
  }
  var filtroAgenda = "proximos"; // hoje | amanha | proximos
  function renderAgenda() {
    listarAgendamentos().then(function (ags) {
      var hojeIso = isoDe(new Date());
      var amanhaData = new Date(); amanhaData.setDate(amanhaData.getDate() + 1);
      var amanhaIso = isoDe(amanhaData);
      var futuros = ags.filter(function (a) {
        if (filtroAgenda === "hoje") return a.dataISO === hojeIso;
        if (filtroAgenda === "amanha") return a.dataISO === amanhaIso;
        return a.dataISO >= hojeIso;
      })
        .sort(function (a, b) { return (a.dataISO + a.hora).localeCompare(b.dataISO + b.hora); });
      var porDia = {};
      futuros.forEach(function (a) { (porDia[a.dataISO] = porDia[a.dataISO] || []).push(a); });
      var diasHtml = Object.keys(porDia).sort().map(function (iso) {
        var itens = porDia[iso].map(function (a) {
          var tag = a.status === "concluido" ? '<span class="status-tag status-concluido">Concluído</span>'
            : a.status === "bloqueado" ? '<span class="status-tag status-bloqueado">Bloqueado</span>'
            : '<span class="status-tag status-agendado">Agendado</span>';
          var whatsNumero = a.clienteWhats
            ? a.clienteWhats.replace(/\D/g, "").replace(/^55/, "")
            : "";
          var whatsLink = whatsNumero
            ? ' · <a href="https://wa.me/55' + esc(whatsNumero) +
              '" target="_blank" rel="noopener">WhatsApp</a>'
            : "";
          // Lembrete de 1 toque: abre o WhatsApp do cliente com a mensagem
          // de confirmação já escrita (nome, serviço, dia e hora).
          var amanha = new Date(); amanha.setDate(amanha.getDate() + 1);
          var quando = iso === hojeIso ? "hoje"
            : iso === isoDe(amanha) ? "amanhã"
            : dataBonita(iso);
          var primeiroNome = String(a.clienteNome || "").trim().split(/\s+/)[0] || "";
          var msgLembrete = "Fala" + (primeiroNome ? ", " + primeiroNome : "") +
            "! Aqui é o Jhon Jhon ✂️ Passando pra confirmar teu horário " + quando +
            " às " + a.hora + (a.servicoNome ? " (" + a.servicoNome + ")" : "") +
            ". Tá de pé? Se precisar remarcar, me avisa por aqui.";
          var lembrarBtn = (a.status === "agendado" && whatsNumero)
            ? '<a class="mini-btn lembrar-btn" href="https://wa.me/55' + esc(whatsNumero) +
              "?text=" + esc(encodeURIComponent(msgLembrete)) +
              '" target="_blank" rel="noopener">Lembrar no WhatsApp</a>'
            : "";
          return '<div class="agenda-item">' +
            '<span class="agenda-hora">' + esc(a.hora) + "</span>" +
            '<span class="agenda-info"><strong>' + esc(a.status === "bloqueado" ? "Horário bloqueado" : a.clienteNome) + "</strong>" +
            "<span>" + esc(a.servicoNome || "") + " · " + duracaoTexto(a.duracaoMin || 30) +
            (a.preco ? " · " + preco(a.preco) : "") + whatsLink + "</span></span>" +
            tag +
            '<span class="agenda-acoes">' + lembrarBtn +
              (a.status === "agendado"
                ? '<button type="button" class="mini-btn" data-concluir="' + a.id + '">Concluir</button>' : "") +
              '<button type="button" class="mini-btn perigo" data-cancelar="' + a.id + '"' +
                ' data-nome="' + esc(a.status === "bloqueado" ? "horário bloqueado" : (a.clienteNome || "cliente")) + '"' +
                ' data-quando="' + esc(dataBonita(iso) + " às " + a.hora) + '"' +
                ' data-bloqueio="' + (a.status === "bloqueado" ? "1" : "") + '">' +
                (a.status === "bloqueado" ? "Desbloquear" : "Cancelar") + "</button>" +
            "</span></div>";
        }).join("");
        return '<div class="admin-dia"><h3 style="text-transform:capitalize">' + esc(dataBonita(iso)) +
          (iso === hojeIso ? " · hoje" : "") + "</h3>" + itens + "</div>";
      }).join("");

      // Inícios possíveis em qualquer dia (semana + sábado), sem o almoço.
      var inicios = {};
      [CFG.horario.blocos.semana, CFG.horario.blocos.sabado].forEach(function (blocos) {
        blocos.forEach(function (bloco) {
          for (var t = minutosDe(bloco.inicio); t < minutosDe(bloco.fim); t += CFG.intervaloMin) inicios[t] = true;
        });
      });
      var opcoesHora = Object.keys(inicios).map(Number).sort(function (a, b) { return a - b; })
        .map(function (t) { return '<option value="' + horaDe(t) + '">' + horaDe(t) + "</option>"; }).join("");
      adminBody.innerHTML =
        '<div class="admin-head"><div><p class="eyebrow">Gestão</p>' +
        '<h2 class="panel-title" style="margin-bottom:0">Sua <em>agenda</em></h2></div>' +
        '<button type="button" class="mini-btn" id="admSair">Sair</button></div>' +
        adminTabsHtml("agenda") +
        '<div class="agenda-filtros" role="group" aria-label="Filtrar agenda">' +
          '<button type="button" data-filtro-agenda="hoje" class="' + (filtroAgenda === "hoje" ? "active" : "") + '">Hoje</button>' +
          '<button type="button" data-filtro-agenda="amanha" class="' + (filtroAgenda === "amanha" ? "active" : "") + '">Amanhã</button>' +
          '<button type="button" data-filtro-agenda="proximos" class="' + (filtroAgenda === "proximos" ? "active" : "") + '">Próximos dias</button>' +
        "</div>" +
        (diasHtml || '<div class="vazio" style="margin-top:1.6rem">Nenhum agendamento por enquanto. Compartilha o site que a cadeira enche ✂</div>') +
        '<div class="bloquear-box"><h3>Bloquear um horário</h3>' +
          '<div class="bloquear-linha">' +
            '<input type="date" id="blkData" value="' + hojeIso + '" min="' + hojeIso + '" aria-label="Dia do bloqueio">' +
            '<select id="blkHora" aria-label="Hora do bloqueio">' + opcoesHora + "</select>" +
            '<button type="button" class="btn btn-outline" id="blkBtn">Bloquear 30 min</button>' +
          "</div></div>" +
        (usandoSupabase
          ? '<p class="demo-aviso">Agenda online: tudo que o cliente agenda no site cai aqui, salvo no banco.</p>'
          : '<p class="demo-aviso">Modo demonstração: os agendamentos ficam salvos neste navegador. ' +
            "Ligando o banco online (Supabase), a agenda passa a valer pra todo mundo ao mesmo tempo.</p>");

      ligarAdminTabs();
      $$("[data-filtro-agenda]", adminBody).forEach(function (b) {
        b.addEventListener("click", function () {
          filtroAgenda = b.getAttribute("data-filtro-agenda");
          renderAgenda();
        });
      });
      $$("[data-concluir]", adminBody).forEach(function (b) {
        b.addEventListener("click", function () {
          atualizarAgendamento(b.getAttribute("data-concluir"), { status: "concluido" }).then(renderAgenda).catch(erroAgenda);
        });
      });
      $$("[data-cancelar]", adminBody).forEach(function (b) {
        b.addEventListener("click", function () {
          var bloqueio = b.getAttribute("data-bloqueio") === "1";
          confirmarAcao({
            titulo: bloqueio ? "Desbloquear horário?" : "Cancelar agendamento?",
            texto: bloqueio
              ? "O horário de " + b.getAttribute("data-quando") + " volta a ficar livre pros clientes agendarem."
              : "Cancelar o horário de " + b.getAttribute("data-nome") + ", " +
                b.getAttribute("data-quando") + "? O horário volta a ficar livre pros outros clientes.",
            sim: bloqueio ? "Sim, desbloquear" : "Sim, cancelar"
          }).then(function (ok) {
            if (!ok) return;
            removerAgendamento(b.getAttribute("data-cancelar")).then(function () {
              toast("Horário liberado.");
              renderAgenda();
            }).catch(erroAgenda);
          });
        });
      });
      $("#blkBtn").addEventListener("click", function () {
        var data = $("#blkData").value, hora = $("#blkHora").value;
        if (!data) { toast("Escolhe o dia do bloqueio."); return; }
        criarAgendamento({
          servicoId: null, servicoNome: "Bloqueio manual", dataISO: data, hora: hora,
          duracaoMin: 30, preco: 0, clienteNome: "", clienteWhats: "", status: "bloqueado"
        }).then(function () { toast("Horário bloqueado: " + hora); renderAgenda(); }).catch(function (e) {
          toast(e && e.conflito ? "Já tem cliente nesse horário!" : "Não consegui bloquear agora.");
        });
      });
    }).catch(function () {
      // Token vencido ou sem internet: volta pro login sem travar a tela.
      if (usandoSupabase && !tokenBarbeiro()) { mostrarLogin(); return; }
      adminBody.innerHTML = '<div class="vazio" style="margin-top:1.6rem">Não consegui carregar a agenda agora. ' +
        'Confere a internet, fecha e abre de novo 🙏</div>';
    });
  }


  /* ---------------- relatório do mês ----------------
     Conta só agendamento de cliente (bloqueio manual fora).
     Faturamento = soma dos preços gravados nos concluídos —
     é estimativa do que entrou pela agenda, não caixa oficial. */
  var mesRelatorio = isoDe(new Date()).slice(0, 7);
  function renderRelatorio() {
    adminBody.innerHTML = '<p style="color:var(--muted-claro)">Carregando o relatório…</p>';
    listarAgendamentosMes(mesRelatorio).then(function (ags) {
      var clientes = ags.filter(function (a) { return a.status !== "bloqueado"; });
      var concluidos = clientes.filter(function (a) { return a.status === "concluido"; });
      var agendados = clientes.filter(function (a) { return a.status === "agendado"; });
      var faturamento = concluidos.reduce(function (soma, a) { return soma + (a.preco || 0); }, 0);
      var porServico = {}, porDia = {};
      clientes.forEach(function (a) {
        var nome = a.servicoNome || "Sem serviço";
        porServico[nome] = (porServico[nome] || 0) + 1;
        porDia[a.dataISO] = (porDia[a.dataISO] || 0) + 1;
      });
      function maior(mapa) {
        var chave = null;
        Object.keys(mapa).forEach(function (k) { if (!chave || mapa[k] > mapa[chave]) chave = k; });
        return chave ? { chave: chave, total: mapa[chave] } : null;
      }
      var topServico = maior(porServico), topDia = maior(porDia);
      var nomeMes = dataDeIso(mesRelatorio + "-01")
        .toLocaleDateString("pt-BR", { month: "long", year: "numeric" });
      adminBody.innerHTML =
        '<div class="admin-head"><div><p class="eyebrow">Gestão</p>' +
        '<h2 class="panel-title" style="margin-bottom:0">Relatório <em>do mês</em></h2></div>' +
        '<button type="button" class="mini-btn" id="admSair">Sair</button></div>' +
        adminTabsHtml("relatorio") +
        '<div class="relatorio-mes"><label for="relMes">Mês</label>' +
          '<input type="month" id="relMes" value="' + mesRelatorio + '"></div>' +
        '<p class="servicos-ajuda" style="text-transform:capitalize">' + esc(nomeMes) + "</p>" +
        '<div class="relatorio-grade">' +
          '<div class="relatorio-card destaque"><span>Faturamento estimado</span><strong>' + preco(faturamento) + "</strong>" +
            "<small>soma dos cortes concluídos na agenda</small></div>" +
          '<div class="relatorio-card"><span>Concluídos</span><strong>' + concluidos.length + "</strong></div>" +
          '<div class="relatorio-card"><span>Agendados</span><strong>' + agendados.length + "</strong></div>" +
          '<div class="relatorio-card"><span>Serviço mais pedido</span><strong class="relatorio-texto">' +
            esc(topServico ? topServico.chave : "—") + "</strong>" +
            (topServico ? "<small>" + topServico.total + " vez(es)</small>" : "") + "</div>" +
          '<div class="relatorio-card"><span>Dia mais cheio</span><strong class="relatorio-texto" style="text-transform:capitalize">' +
            esc(topDia ? dataBonita(topDia.chave) : "—") + "</strong>" +
            (topDia ? "<small>" + topDia.total + " agendamento(s)</small>" : "") + "</div>" +
        "</div>" +
        '<p class="demo-aviso">O faturamento é uma <strong>estimativa</strong>: soma o preço de cada ' +
        "agendamento marcado como concluído. Corte fora da agenda ou desconto na hora não entra aqui.</p>";
      ligarAdminTabs();
      $("#relMes").addEventListener("change", function (e) {
        if (e.target.value) { mesRelatorio = e.target.value; renderRelatorio(); }
      });
    }).catch(function () {
      adminBody.innerHTML = '<div class="vazio" style="margin-top:1.6rem">Não consegui carregar o relatório agora. ' +
        "Confere a internet e tenta de novo 🙏</div>";
    });
  }


  /* ---------------- entrada / saída do app ---------------- */
  function mostrarLogin(aviso) {
    telaApp.hidden = true;
    telaLogin.hidden = false;
    renderLogin(aviso);
  }
  function entrarNoApp() {
    telaLogin.hidden = true;
    telaApp.hidden = false;
    renderAgenda();
  }
  function iniciar() {
    if (!usandoSupabase) {
      // Demonstração só quando a config está com placeholder/vazia.
      if (sessionStorage.getItem(ADMIN_KEY) === "1") entrarNoApp();
      else mostrarLogin();
      return;
    }
    if (!tokenBarbeiro()) { mostrarLogin(); return; }
    verificarPapelBarbearia().then(function (ok) {
      if (ok) { entrarNoApp(); return; }
      // Token vencido? Tenta renovar uma vez antes de pedir login.
      return renovarSessao().then(function (renovou) {
        if (!renovou) { limparSessao(); mostrarLogin(); return; }
        return verificarPapelBarbearia().then(function (ok2) {
          if (ok2) entrarNoApp();
          else {
            limparSessao();
            mostrarLogin("Esse login não é o do dono da barbearia, então a gestão não abre pra ele.");
          }
        });
      });
    }).catch(function () { mostrarLogin(); });
  }
  iniciar();
})();
