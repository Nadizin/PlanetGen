<a id="readme-top"></a>

[![Stargazers][stars-shield]][stars-url]
[![Issues][issues-shield]][issues-url]
[![License][license-shield]][license-url]

<br />
<div align="center">
  <a href="https://github.com/Nadizin/PlanetGen">
    <img src="assets/logo.png" alt="Logo do PlanetGen" width="80" height="80">
  </a>

  <h3 align="center">PlanetGen</h3>

  <p align="center">
    Aplicativo desktop open-source para Windows e Linux que gera e simula planetas em 2D e 3D a partir de seeds.
    <br />
    <a href="https://github.com/Nadizin/PlanetGen"><strong>Explorar documentação »</strong></a>
    <br />
    <br />
    <a href="https://github.com/Nadizin/PlanetGen/issues/new?labels=bug">Reportar Bug</a>
    &middot;
    <a href="https://github.com/Nadizin/PlanetGen/issues/new?labels=enhancement">Sugerir Funcionalidade</a>
  </p>
</div>

<details>
  <summary>Índice</summary>
  <ol>
    <li>
      <a href="#sobre-o-projeto">Sobre o Projeto</a>
      <ul>
        <li><a href="#feito-com">Feito Com</a></li>
      </ul>
    </li>
    <li>
      <a href="#comecando">Começando</a>
      <ul>
        <li><a href="#pre-requisitos">Pré-requisitos</a></li>
        <li><a href="#instalacao">Instalação</a></li>
        <li><a href="#nixos">NixOS</a></li>
      </ul>
    </li>
    <li><a href="#uso">Uso</a></li>
    <li><a href="#estrutura-do-projeto">Estrutura do Projeto</a></li>
    <li><a href="#licenca">Licença</a></li>
    <li><a href="#contato">Contato</a></li>
  </ol>
</details>

## Sobre o Projeto

[![Prévia do mapa gerado pelo PlanetGen][product-screenshot]](https://github.com/Nadizin/PlanetGen)

O PlanetGen nasceu da vontade de ter uma ferramenta simples e direta para gerar planetas inteiros, com relevo, clima e dados físicos parecidos com os que aparecem no Universe Sandbox, mas com foco principal em mapas 2D. A geração roda em Rust com multi-threading (`rayon`) e usa um PRNG determinístico (`SplitMix64` e `Xoshiro256**`), de modo que uma mesma seed produz o mesmo planeta tanto no Windows quanto no Linux.

A maior parte dos mundos sorteados no modo padrão é habitável ou terraformada, embora também apareçam planetas áridos, congelados, vulcânicos, tóxicos ou rochosos sem atmosfera. Todo o terreno é calculado sobre uma esfera 3D para evitar emendas nos polos e no meridiano de 180°, passando por simulação de placas tectônicas, erosão hidráulica, ventos, sombra de chuva orográfica, rios, biomas e fronteiras territoriais.

O que o aplicativo já traz nesta versão:

- **Onze classes planetárias e preset Terra + Sol**: além de mundos terraformados, oceânicos, supercontinentes, frios habitáveis, marcianos pós-terraformação, áridos, congelados, vulcânicos, sem atmosfera e tóxicos, há um preset com os parâmetros reais da Terra e do Sol (raio, densidade, gravidade, inclinação axial, composição atmosférica, temperatura de equilíbrio e luminosidade solar).
- **Estrela, física orbital e atmosfera personalizáveis**: os painéis laterais permitem ajustar massa, raio e temperatura da estrela hospedeira (com cálculo da luminosidade e da zona habitável), parâmetros físicos e orbitais do planeta (com período orbital pela 3ª Lei de Kepler) e pressão e mistura de gases (`N₂`, `O₂`, `CO₂`, `Ar`, `CH₄`, `SO₂`) ligados diretamente ao efeito estufa e à temperatura final.
- **Placas tectônicas com cinemática esférica**: tamanhos hierárquicos (placas maiores, médias e microplacas), curvatura e falhas transformantes em duas etapas e movimento por polos de Euler (`v = ω × p`), variando naturalmente entre zonas convergentes, transformantes e divergentes ao longo da mesma fronteira.
- **Hotspots vulcânicos discretos**: plumas mantélicas aleatórias (configuráveis de 0 a 20 nas configurações) que interagem com o movimento das placas, gerando cadeias curvas de ilhas vulcânicas e montes submarinos nos oceanos ou platôs e caldeiras nos continentes, com marcadores dedicados nas camadas Tectônica e Infravermelho.
- **Gelo polar e relevo continental realistas**: oceanos polares abertos permanecem líquidos sob ação da inércia térmica e de correntes quentes, enquanto o gelo se concentra sobre continentes polares (com isolamento térmico e feedback de albedo, como na Antártica), bacias fechadas e plataformas costeiras. As planícies continentais ficam amplas e contínuas, contrastando diretamente com cordilheiras tectônicas e alguns cinturões antigos erodidos, sem ruído excessivo de pequenas elevações.
- **Atlas PBR geológico embutido e splatting na GPU (2D e 3D)**: oito materiais CC0 da Poly Haven (dossel de floresta, planície/solo, dunas, rocha alpina estratificada, basalto fraturado, gelo glacial, regolito craterizado e sedimento costeiro) empacotados em WebP RGB (`1,54 MB`, sem acesso à internet em execução) e compartilhados como `TEXTURE_2D_ARRAY` entre o mapa 2D WebGL2 e o planeta 3D em Three.js. O shader faz mistura contínua Top-2 por pesos físicos, Hex-Tiling estocástico progressivo por zoom e distância, UV híbrida polar no globo 3D e lava emissiva em corpo negro para vulcões e hotspots. Na barra superior e nas configurações do programa é possível alternar entre o novo **Satélite PBR** e o **Satélite Clássico** anterior.
- **Ventos 2D, chuva orográfica e sombra de chuva**: circulação atmosférica de três células (Alísios, Ventos de Oeste e Ventos Polares) com deflexão de Coriolis, ondas de Rossby e desvio por relevo. A umidade vinda dos oceanos é advectada em 2D: encostas a barlavento recebem chuva forte e vegetação mais densa, enquanto regiões a sotavento ficam secas. A aba **Água & Hidrologia** exibe escala de precipitação, setas de direção do vento (ligáveis/desligáveis) e leitura de vento e efeito orográfico no inspetor de ponto.
- **Pós-processamento orbital leve**: curva tonal ACES, gradação de cores estilo imagem de satélite com contraste mais profundo no modo Satélite PBR (sem véu azulado plano no 2D), plumas de sedimento na foz dos grandes rios e névoa atmosférica proporcional à pressão de cada planeta (desligada em mundos sem atmosfera).
- **Rodapé fixo e configurações do programa**: os botões de gerar e aplicar ficam fixos na base do painel esquerdo, destacando **Aplicar alterações** quando há mudanças pendentes. O botão de engrenagem na barra superior abre preferências salvas em `localStorage`: auto-aplicar com debounce de 300 ms, qualidade das texturas/GPU (Equilibrado ou Alto), pós-processamento orbital e projeção 2D padrão ao abrir.
- **Cinco projeções 2D**: Mollweide (Equal-Area, padrão ao abrir), Planisfério (Natural Earth), Robinson, Equiretangular e Mercator.
- **Oito modos de visualização**: Satélite, Relevo, Infravermelho Térmico (baseado em radiação σT⁴), Água e Hidrologia, Biomas, Tectônica, Territórios e Planisfério físico-político.
- **LOD adaptativo no mapa 2D**: a resolução base fica leve de longe e o backend gera tiles regionais de maior resolução conforme o usuário aproxima o zoom, mantendo bordas de territórios e litorais nítidos sem pesar o uso diário.
- **Planeta 3D manipulável**: renderizado em Three.js com iluminação total em 360° por padrão (além do modo Dia/Noite opcional), *normal map*, relevo 3D ajustável, nuvens, atmosfera, grade de latitude/longitude e rotação livre por mouse ou teclado.
- **Controle de territórios**: é possível ativar ou desativar a geração de territórios nas configurações, além de ocultar ou mostrar nomes, capitais e cidades a qualquer momento pela barra superior.
- **Painel de telemetria e inspeção por ponto**: exibe massa, raio, densidade, gravidade, velocidade de escape, órbita, inclinação axial, pressão e composição atmosférica, temperaturas (mínima, média e máxima em °C e K), cobertura de água, índice ESI e lista de territórios.

<p align="right">(<a href="#readme-top">voltar ao topo</a>)</p>

### Feito Com

* [![Rust][Rust-badge]][Rust-url]
* [![Tauri][Tauri-badge]][Tauri-url]
* [![React][React-badge]][React-url]
* [![TypeScript][TypeScript-badge]][TypeScript-url]
* [![Three.js][Three-badge]][Three-url]
* [![WebGL2][WebGL-badge]][WebGL-url]
* [![Tailwind CSS][Tailwind-badge]][Tailwind-url]

<p align="right">(<a href="#readme-top">voltar ao topo</a>)</p>

## Começando

Você pode baixar o executável pronto para Windows na aba de [Releases](https://github.com/Nadizin/PlanetGen/releases) (mantendo `planetgen.exe` e `WebView2Loader.dll` na mesma pasta) ou compilar o projeto a partir do código-fonte.

### Pré-requisitos

- [Node.js](https://nodejs.org/) 20 ou superior
- [Rust](https://www.rust-lang.org/tools/install) (canal `stable`) e Cargo
- No **Linux (Debian/Ubuntu)**, as dependências de sistema do Tauri/WebKitGTK:

  ```bash
  sudo apt install libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev
  ```

### Instalação

1. Clone o repositório:

   ```bash
   git clone https://github.com/Nadizin/PlanetGen.git
   cd PlanetGen
   ```

2. Instale as dependências do frontend:

   ```bash
   npm install
   ```

3. Rode em modo de desenvolvimento:

   ```bash
   npm run tauri dev
   ```

   *(No Windows PowerShell com política de scripts restrita, substitua `npm` por `npm.cmd`.)*

4. Para gerar o executável ou instalador de produção:

   ```bash
   npm run tauri build
   ```

   Os arquivos finais ficam em `src-tauri/target/release/` (e os instaladores em `src-tauri/target/release/bundle/`). No Windows, caso queira apenas o binário portátil sem instalador, use `npm run tauri build -- --no-bundle`.

### NixOS

No NixOS, o Tauri precisa do WebKitGTK e das bibliotecas GTK disponíveis durante a compilação e a execução. A forma mais prática é entrar em um shell temporário com as ferramentas do projeto.

#### Opção 1: `nix-shell` com `shell.nix`

*Na raiz do repositório:*

Entre no ambiente e instale as dependências JavaScript:

```bash
nix-shell
npm install
```

Para abrir o PlanetGen em modo de desenvolvimento:

```bash
npm run tauri dev
```

Para gerar os pacotes de produção:

```bash
npm run tauri build
```

Os artefatos Linux ficam em `src-tauri/target/release/bundle/` (por exemplo, `.deb` e `.AppImage`). O `nix-shell` deve permanecer aberto enquanto os comandos `npm run tauri ...` estiverem em execução.

No NixOS, o `linuxdeploy` pode falhar ao processar bibliotecas do ambiente Nix. Para gerar o AppImage sem a etapa de `strip`, use:

```bash
NO_STRIP=true npm run tauri build -- --bundles appimage
```

O aviso do Vite sobre chunks maiores que 500 kB não interrompe a compilação. Se o comando ainda terminar com `failed to run linuxdeploy`, repita com `--verbose` e consulte as linhas anteriores ao erro para ver a causa específica.

#### Opção 2: `nix shell` sem usar arquivo

Se preferir não usar `shell.nix`, entre em um shell com os pacotes diretamente. Este comando requer flakes habilitados:

```bash
nix shell nixpkgs#nodejs_22 nixpkgs#rustc nixpkgs#cargo nixpkgs#pkg-config \
  nixpkgs#gnumake nixpkgs#gcc nixpkgs#openssl nixpkgs#librsvg nixpkgs#xz \
  nixpkgs#webkitgtk_4_1 nixpkgs#gtk3 nixpkgs#glib nixpkgs#libsoup_3 \
  nixpkgs#libayatana-appindicator nixpkgs#wrapGAppsHook4
```

Dentro desse shell, execute `npm install` e depois `npm run tauri dev` ou `npm run tauri build`, conforme a etapa desejada. Se os flakes não estiverem habilitados, use a opção `nix-shell` acima.

Confirme que a CLI local do Tauri foi instalada antes de iniciar:

```bash
npm exec tauri -- --version
```

Se aparecer `tauri: comando não encontrado`, instale novamente as dependências JavaScript na raiz do repositório e repita a checagem:

```bash
npm install
npm exec tauri -- --version
npm run tauri dev
```

Se o erro mencionar `liblzma.so.5`, confira se o pacote `xz` está no shell e reabra o ambiente com `nix-shell`. A CLI nativa do Tauri carrega essa biblioteca em tempo de execução no NixOS. Para erros de módulo ausente sem essa mensagem, confirme também que `npm install` terminou sem falhas e instalou `@tauri-apps/cli`.

#### Instalar o aplicativo já compilado

Se você baixou um `.AppImage` nas Releases, marque-o como executável e rode:

```bash
chmod +x PlanetGen_*.AppImage
./PlanetGen_*.AppImage
```

O `.deb` é destinado a distribuições baseadas em Debian e não é o formato recomendado para instalar diretamente no NixOS. No NixOS, prefira o AppImage ou compile o projeto dentro do shell descrito acima.

Se o WebKitGTK não for encontrado, confira se `pkg-config` e `webkitgtk_4_1` estão dentro do ambiente Nix antes de rodar o comando. Os requisitos de Linux usados nesta seção seguem o [guia oficial do Tauri](https://v2.tauri.app/start/prerequisites/) e a [página de Tauri no NixOS Wiki](https://wiki.nixos.org/wiki/Tauri).

<p align="right">(<a href="#readme-top">voltar ao topo</a>)</p>

## Uso

Ao abrir o aplicativo, um planeta aleatório já é gerado e exibido em projeção Mollweide. A partir daí, você pode ajustar tipo, seed, nível da água, temperatura, quantidade de placas tectônicas, rugosidade, umidade e territórios no painel esquerdo.

Atalhos disponíveis fora dos campos de texto:

| Tecla | Ação |
| :--- | :--- |
| `1` a `8` | Alterna entre os modos de mapa (Satélite, Relevo, Infravermelho, Água, Biomas, Tectônica, Territórios e Planisfério) |
| `Tab` | Alterna entre o Mapa 2D e o Planeta 3D |
| `G` | Gera um novo planeta aleatório |
| Setas (no 3D) | Giram o planeta |

Outras ações úteis:

- Clique em qualquer ponto do mapa 2D ou do planeta 3D para fixar o inspetor de coordenadas com altitude, profundidade, temperatura, fluxo infravermelho, umidade, placa tectônica e território.
- Use o botão **Nomes/Territórios** na barra superior para ligar ou desligar rótulos rapidamente, ou desmarque **Gerar territórios e nomes** nas configurações para criar mundos puramente físicos.
- Use **Gerar 4 Planetas na Galeria** para comparar seeds lado a lado e clique no ícone de download no topo para abrir a janela de exportação (camada, visual PBR ou Clássico no Satélite, projeção, resolução até 8192×4096 com renderização em blocos e codificação nativa em Rust para PNG/WebP/JPEG, além de nuvens, grade, nomes e setas de vento).

<p align="right">(<a href="#readme-top">voltar ao topo</a>)</p>

## Estrutura do Projeto

```text
├── assets/                   # Ícone e imagem de prévia do README
├── src/
│   ├── components/
│   │   ├── ControlPanel.tsx      # Configurações de geração e galeria da sessão
│   │   ├── Globe3DCanvas.tsx     # Visualizador de Planeta 3D em Three.js
│   │   ├── Map2DCanvas.tsx       # Mapa 2D em WebGL2 com projeções e LOD adaptativo
│   │   ├── PlanetStatsPanel.tsx  # Painel de física, atmosfera, biomas e territórios
│   │   ├── PointInspectorHud.tsx # Leitura detalhada do ponto selecionado
│   │   └── TopBar.tsx            # Barra superior, camadas e alternância 2D/3D
│   ├── lib/
│   │   ├── api.ts                # Chamadas IPC para o backend Rust
│   │   ├── detailTexture.ts      # Textura procedural tileável para o mapa 2D
│   │   ├── legends.ts            # Escalas e legendas de cada camada
│   │   ├── projections.ts        # Projeções Mollweide, Natural Earth, Robinson, Equiretangular e Mercator
│   │   └── types.ts              # Tipos compartilhados entre interface e backend
│   └── App.tsx
└── src-tauri/
    └── src/
        ├── lib.rs                # Comandos Tauri e cache de histórico
        ├── main.rs               # Ponto de entrada desktop
        └── planet/
            ├── climate.rs        # Parâmetros físicos, ESI, temperatura, umidade e rios
            ├── mod.rs            # Orquestração, inspeção de ponto e testes unitários
            ├── noise.rs          # PRNG determinístico, Perlin 3D, FBM, ridged, Worley e dunas
            ├── renderer.rs       # Renderização das 8 camadas, tiles regionais e normal map
            ├── tectonics.rs      # Placas tectônicas, crateras e erosão hidráulica
            ├── territories.rs    # Territórios (Dijkstra ponderado por relevo) e cidades
            └── types.rs          # Estruturas de dados da simulação
```

<p align="right">(<a href="#readme-top">voltar ao topo</a>)</p>

## Releases automáticas

O workflow [release.yml](.github/workflows/release.yml) compila os pacotes no GitHub Actions quando uma tag `v*` é enviada ao repositório. Ele cria uma release publicada com AppImage e `.deb` para Linux, além dos instaladores `.exe` (NSIS) e `.msi` para Windows.

Antes de criar uma versão, mantenha o número de versão sincronizado em `package.json`, `package-lock.json`, `src-tauri/Cargo.toml` e `src-tauri/tauri.conf.json`. Depois, crie e envie a tag correspondente:

```bash
git tag v0.5.0
git push origin v0.5.0
```

Troque `0.5.0` pela versão preparada. Acompanhe o processo na aba **Actions** do GitHub; quando os dois builds terminarem, os arquivos estarão anexados à release da tag.

## Licença

Distribuído sob a licença MIT. Consulte o arquivo [LICENSE](LICENSE) para mais detalhes.

<p align="right">(<a href="#readme-top">voltar ao topo</a>)</p>

## Contato

Nadizin - [@Nadizin](https://github.com/Nadizin)

Link do projeto: [https://github.com/Nadizin/PlanetGen](https://github.com/Nadizin/PlanetGen)

<p align="right">(<a href="#readme-top">voltar ao topo</a>)</p>

<!-- MARKDOWN LINKS & IMAGES -->
[stars-shield]: https://img.shields.io/github/stars/Nadizin/PlanetGen.svg?style=for-the-badge
[stars-url]: https://github.com/Nadizin/PlanetGen/stargazers
[issues-shield]: https://img.shields.io/github/issues/Nadizin/PlanetGen.svg?style=for-the-badge
[issues-url]: https://github.com/Nadizin/PlanetGen/issues
[license-shield]: https://img.shields.io/github/license/Nadizin/PlanetGen.svg?style=for-the-badge
[license-url]: https://github.com/Nadizin/PlanetGen/blob/main/LICENSE
[product-screenshot]: assets/preview-map.png
[Rust-badge]: https://img.shields.io/badge/Rust-000000?style=for-the-badge&logo=rust&logoColor=white
[Rust-url]: https://www.rust-lang.org/
[Tauri-badge]: https://img.shields.io/badge/Tauri_v2-24C8DB?style=for-the-badge&logo=tauri&logoColor=white
[Tauri-url]: https://tauri.app/
[React-badge]: https://img.shields.io/badge/React-20232A?style=for-the-badge&logo=react&logoColor=61DAFB
[React-url]: https://react.dev/
[TypeScript-badge]: https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white
[TypeScript-url]: https://www.typescriptlang.org/
[Three-badge]: https://img.shields.io/badge/Three.js-000000?style=for-the-badge&logo=three.js&logoColor=white
[Three-url]: https://threejs.org/
[WebGL-badge]: https://img.shields.io/badge/WebGL2-990000?style=for-the-badge&logo=webgl&logoColor=white
[WebGL-url]: https://www.khronos.org/webgl/
[Tailwind-badge]: https://img.shields.io/badge/Tailwind_CSS-38B2AC?style=for-the-badge&logo=tailwind-css&logoColor=white
[Tailwind-url]: https://tailwindcss.com/
