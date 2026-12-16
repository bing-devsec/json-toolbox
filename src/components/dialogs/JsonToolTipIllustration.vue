<template>
    <div class="tip-illustration" :data-tip-visual="tipId" :data-tip-locale="locale" aria-hidden="true">
        <!-- 场景 1：侧边栏标签页（默认 1 个标签页 → 新建标签页 2 → 右键复制副本 → 双击副本改名 → 按住拖动排序） -->
        <svg v-if="tipId === 'tabs'" class="tip-svg" viewBox="0 0 460 156" fill="none">
            <rect class="svg-frame-pane" x="24" y="10" width="412" height="136"></rect>
            <rect class="svg-sidebar" x="24" y="10" width="111" height="136"></rect>
            <rect class="svg-header" x="24" y="10" width="111" height="29"></rect>
            <rect class="svg-divider-v" x="135" y="10" width="1.5" height="136"></rect>
            <rect class="svg-btn-soft svg-anim-tabs-newbtn" x="33" y="16" width="94" height="18" rx="4"></rect>
            <text class="svg-text-muted" x="80" y="28.5" text-anchor="middle">{{ visualTxt.newTab }}</text>

            <!-- 标签页 1：初始唯一且处于激活状态，拖动排序时顺滑下移让位 -->
            <g class="svg-anim-tabs-t1">
                <rect class="svg-tab-active svg-anim-tabs-t1-active" x="32" y="47" width="96" height="24" rx="4"></rect>
                <text class="svg-text-muted" x="42" y="62.5">1</text>
                <text class="svg-text-accent svg-anim-tabs-t1-active" x="42" y="62.5">1</text>
                <g class="svg-trash-icon svg-anim-tabs-t1-trash" transform="translate(113, 54)">
                    <path d="M 1 2.5 L 8 2.5"></path>
                    <path d="M 3 2.5 L 3 1.3 L 6 1.3 L 6 2.5"></path>
                    <path d="M 2 2.5 L 2.5 8.8 L 6.5 8.8 L 7 2.5"></path>
                    <path d="M 3.8 4.4 L 3.8 7 M 5.2 4.4 L 5.2 7"></path>
                </g>
            </g>

            <!-- 标签页 2：点击「+ 新建标签页」后出现并激活 -->
            <g class="svg-anim-tabs-t2">
                <rect class="svg-tab-idle" x="32" y="76" width="96" height="24" rx="4"></rect>
                <rect class="svg-tab-active svg-anim-tabs-t2-active" x="32" y="76" width="96" height="24" rx="4"></rect>
                <text class="svg-text-muted" x="42" y="91.5">2</text>
                <text class="svg-text-accent svg-anim-tabs-t2-active" x="42" y="91.5">2</text>
                <g class="svg-trash-icon" transform="translate(113, 83)">
                    <path d="M 1 2.5 L 8 2.5"></path>
                    <path d="M 3 2.5 L 3 1.3 L 6 1.3 L 6 2.5"></path>
                    <path d="M 2 2.5 L 2.5 8.8 L 6.5 8.8 L 7 2.5"></path>
                    <path d="M 3.8 4.4 L 3.8 7 M 5.2 4.4 L 5.2 7"></path>
                </g>
            </g>

            <!-- 标签页 3（副本）：右键复制后出现，双击后逐字删去旧名并逐字输入新名 -->
            <g class="svg-anim-tabs-t3">
                <rect class="svg-tab-active" x="32" y="105" width="96" height="24" rx="4"></rect>
                <rect class="svg-tab-editing svg-anim-tabs-t3-edit" x="32" y="105" width="96" height="24" rx="4"></rect>
                <rect class="svg-tab-dragging svg-anim-tabs-t3-drag" x="32" y="105" width="96" height="24" rx="4"></rect>
                <text class="svg-text-accent svg-anim-del-0" x="42" y="120.5">{{ deleteFrames[0] }}</text>
                <text class="svg-text-accent svg-anim-del-1" x="42" y="120.5">{{ deleteFrames[1] }}</text>
                <text class="svg-text-accent svg-anim-del-2" x="42" y="120.5">{{ deleteFrames[2] }}</text>
                <text class="svg-text-accent svg-anim-type-1" x="42" y="120.5">{{ typeFrames[0] }}</text>
                <text class="svg-text-accent svg-anim-type-2" x="42" y="120.5">{{ typeFrames[1] }}</text>
                <text class="svg-text-accent svg-anim-type-3" x="42" y="120.5">{{ typeFrames[2] }}</text>
                <text class="svg-text-accent svg-anim-type-4" x="42" y="120.5">{{ typeFrames[3] }}</text>
                <g class="svg-anim-caret-pos">
                    <rect class="svg-caret svg-anim-caret-blink" x="42" y="111" width="1.5" height="12"></rect>
                </g>
                <g class="svg-trash-icon" transform="translate(113, 112)">
                    <path d="M 1 2.5 L 8 2.5"></path>
                    <path d="M 3 2.5 L 3 1.3 L 6 1.3 L 6 2.5"></path>
                    <path d="M 2 2.5 L 2.5 8.8 L 6.5 8.8 L 7 2.5"></path>
                    <path d="M 3.8 4.4 L 3.8 7 M 5.2 4.4 L 5.2 7"></path>
                </g>
            </g>

            <line class="svg-drop-line svg-anim-tabs-dropline" x1="32" y1="44.5" x2="128" y2="44.5"></line>

            <rect class="svg-header" x="136.5" y="10" width="299.5" height="29"></rect>
            <line class="svg-line" x1="136.5" y1="39" x2="436" y2="39"></line>
            <text class="svg-text-muted" x="150" y="28.5">{{ visualTxt.editorPane }}</text>

            <g class="svg-anim-save-pill">
                <rect class="svg-pill-success" x="364" y="16" width="60" height="18" rx="9"></rect>
                <text class="svg-text-success" x="394" y="28.5" text-anchor="middle">{{ visualTxt.autoSaved }}</text>
            </g>

            <rect class="svg-code-dim" x="152" y="54" width="126" height="8" rx="3"></rect>
            <rect class="svg-code-accent" x="166" y="70" width="174" height="8" rx="3"></rect>
            <rect class="svg-code-dim" x="166" y="86" width="142" height="8" rx="3"></rect>
            <rect class="svg-code-dim" x="152" y="102" width="98" height="8" rx="3"></rect>
            <rect class="svg-frame-stroke" x="24" y="10" width="412" height="136"></rect>

            <!-- 标签页 2 右键菜单 -->
            <g class="svg-anim-ctx-pop">
                <rect class="svg-popover" x="104" y="78" width="110" height="72" rx="6"></rect>
                <rect class="svg-popover-hover svg-anim-ctx-hover" x="109" y="104" width="100" height="21" rx="4"></rect>
                <g class="svg-menu-icon" transform="translate(114, 88.5)">
                    <path d="M 1.2 6.8 L 1.6 4.8 L 5.4 1 L 7 2.6 L 3.2 6.4 Z"></path>
                </g>
                <text class="svg-text-main" x="127" y="96">{{ visualTxt.menuRename }}</text>
                <g class="svg-menu-icon-accent" transform="translate(114, 110.5)">
                    <rect x="2.6" y="1" width="4.4" height="5.2" rx="0.8"></rect>
                    <path d="M 1.2 2.8 L 1.2 7.2 L 5.2 7.2"></path>
                </g>
                <text class="svg-text-accent" x="127" y="118">{{ visualTxt.menuDuplicate }}</text>
                <g class="svg-trash-icon" transform="translate(113.5, 131.5)">
                    <path d="M 1 2.2 L 7.5 2.2"></path>
                    <path d="M 2.8 2.2 L 2.8 1.2 L 5.7 1.2 L 5.7 2.2"></path>
                    <path d="M 1.9 2.2 L 2.3 7.8 L 6.2 7.8 L 6.6 2.2"></path>
                    <path d="M 3.6 3.9 L 3.6 6.2 M 4.9 3.9 L 4.9 6.2"></path>
                </g>
                <text class="svg-text-danger" x="127" y="139.5">{{ visualTxt.menuDelete }}</text>
            </g>

            <!-- 点击波纹与动作提示气泡 -->
            <circle class="svg-ripple svg-anim-tabs-r-new" cx="82" cy="25" r="9"></circle>
            <circle class="svg-ripple-right svg-anim-tabs-r-rclick" cx="78" cy="88" r="10"></circle>
            <circle class="svg-ripple svg-anim-tabs-r-dup" cx="154" cy="114" r="9"></circle>
            <circle class="svg-ripple svg-anim-tabs-r-dbl1" cx="72" cy="117" r="9"></circle>
            <circle class="svg-ripple svg-anim-tabs-r-dbl2" cx="72" cy="117" r="12"></circle>

            <g class="svg-anim-tabs-pill-rclick">
                <rect class="svg-action-pill" x="88" y="65" width="38" height="16" rx="8"></rect>
                <text class="svg-action-text" x="107" y="76" text-anchor="middle">{{ visualTxt.rightClickHint }}</text>
            </g>
            <g class="svg-anim-tabs-pill-dbl">
                <rect class="svg-action-pill" x="86" y="92" width="38" height="16" rx="8"></rect>
                <text class="svg-action-text" x="105" y="103" text-anchor="middle">{{ visualTxt.dblClickHint }}</text>
            </g>
            <g class="svg-anim-tabs-pill-drag">
                <rect class="svg-action-pill" x="86" y="76" width="38" height="16" rx="8"></rect>
                <text class="svg-action-text" x="105" y="87" text-anchor="middle">{{ visualTxt.dragHint }}</text>
            </g>

            <!-- 鼠标指针 -->
            <g class="svg-cursor svg-anim-tabs-cursor">
                <g class="svg-cursor-body svg-anim-tabs-press">
                    <path class="svg-cursor-arrow" d="M 0 0 L 0 15.5 L 4.1 11.8 L 7.1 18.6 L 9.7 17.5 L 6.7 10.7 L 12.6 10.7 Z"></path>
                </g>
            </g>
        </svg>

        <!-- 场景 2：快捷键（双栏预览区外形 + Command/Ctrl+F 搜索匹配 + Ctrl+G 跳行 + 双击字符串复制） -->
        <svg v-else-if="tipId === 'shortcuts'" class="tip-svg" viewBox="0 0 460 156" fill="none">
            <rect class="svg-frame-pane" x="24" y="10" width="412" height="136"></rect>
            <!-- 左侧编辑区微缩参考：衬托右侧预览区域 -->
            <rect class="svg-sidebar" x="24" y="10" width="64" height="136"></rect>
            <rect class="svg-header" x="24" y="10" width="64" height="25"></rect>
            <line class="svg-line" x1="24" y1="35" x2="88" y2="35"></line>
            <text class="svg-text-micro" x="56.5" y="26.5" text-anchor="middle">{{ visualTxt.editorPane }}</text>
            <rect class="svg-code-dim" x="33" y="48" width="38" height="6" rx="2.5"></rect>
            <rect class="svg-code-dim" x="37" y="62" width="42" height="6" rx="2.5"></rect>
            <rect class="svg-code-dim" x="37" y="76" width="32" height="6" rx="2.5"></rect>
            <rect class="svg-code-dim" x="33" y="90" width="24" height="6" rx="2.5"></rect>

            <!-- 中间分隔条 -->
            <rect class="svg-divider-col" x="88" y="10" width="6" height="136"></rect>
            <line class="svg-line" x1="88" y1="10" x2="88" y2="146"></line>
            <line class="svg-line" x1="94" y1="10" x2="94" y2="146"></line>

            <!-- 右侧预览区：标题栏、行号栏、实际 JSON 结构 -->
            <rect class="svg-header" x="94" y="10" width="342" height="25"></rect>
            <line class="svg-line" x1="94" y1="35" x2="436" y2="35"></line>
            <circle class="svg-btn-primary" cx="104" cy="23" r="3"></circle>
            <text class="svg-text-accent" x="112" y="26.5">{{ visualTxt.previewPane }}</text>
            <rect class="svg-btn-soft" x="376" y="17" width="14" height="12" rx="3"></rect>
            <rect class="svg-btn-soft" x="394" y="17" width="14" height="12" rx="3"></rect>
            <rect class="svg-btn-soft" x="412" y="17" width="14" height="12" rx="3"></rect>

            <rect class="svg-gutter" x="94" y="35" width="30" height="111"></rect>
            <line class="svg-line" x1="124" y1="35" x2="124" y2="146"></line>

            <text class="svg-lineno" x="109" y="54" text-anchor="middle">40</text>
            <text class="svg-lineno" x="109" y="73" text-anchor="middle">41</text>
            <text class="svg-lineno" x="109" y="92" text-anchor="middle">42</text>
            <text class="svg-lineno svg-anim-line42-num" x="109" y="92" text-anchor="middle">42</text>
            <text class="svg-lineno" x="109" y="111" text-anchor="middle">43</text>
            <text class="svg-lineno" x="109" y="130" text-anchor="middle">44</text>

            <rect class="svg-row-highlight svg-anim-line42-bg" x="124.5" y="81.5" width="311.5" height="16"></rect>
            <rect class="svg-caret svg-anim-line42-caret" x="141" y="83.5" width="1.5" height="12"></rect>

            <rect class="svg-code-match svg-anim-match-a" x="185" y="63.5" width="18.5" height="13" rx="2"></rect>
            <rect class="svg-code-match-active svg-anim-match-a-active" x="185" y="63.5" width="18.5" height="13" rx="2"></rect>
            <rect class="svg-code-match svg-anim-match-b" x="191" y="101.5" width="18.5" height="13" rx="2"></rect>
            <rect class="svg-code-match-active svg-anim-match-b-active" x="191" y="101.5" width="18.5" height="13" rx="2"></rect>
            <rect class="svg-selection svg-anim-dbl-select" x="184" y="101.5" width="56" height="13" rx="2.5"></rect>

            <text class="svg-code-mono" x="134" y="54">{</text>
            <text class="svg-code-mono" x="144" y="73">"id":</text>
            <text class="svg-code-mono-str" x="180" y="73">"ord_8821",</text>
            <text class="svg-code-mono" x="144" y="92">"status":</text>
            <text class="svg-code-mono-str" x="204" y="92">"paid",</text>
            <text class="svg-code-mono" x="144" y="111">"tag":</text>
            <text class="svg-code-mono-str" x="186" y="111">"ord_vip"</text>
            <text class="svg-code-mono" x="134" y="130">}</text>
            <rect class="svg-frame-stroke" x="24" y="10" width="412" height="136"></rect>

            <!-- 过程 1：全文本搜索输入框逐字键入 ord 并命中 1/2 → 2/2 -->
            <g class="svg-anim-find-bar">
                <rect class="svg-popover" x="270" y="39" width="158" height="24" rx="5"></rect>
                <rect class="svg-kbd" x="276" y="43" width="90" height="16" rx="3"></rect>
                <text class="svg-code-mono-main svg-anim-find-t1" x="282" y="54">o</text>
                <text class="svg-code-mono-main svg-anim-find-t2" x="282" y="54">or</text>
                <text class="svg-code-mono-main svg-anim-find-t3" x="282" y="54">ord</text>
                <g class="svg-anim-find-caret-pos">
                    <rect class="svg-caret svg-anim-find-caret-blink" x="282" y="45.5" width="1.3" height="11"></rect>
                </g>
                <text class="svg-text-accent svg-anim-find-c1" x="398" y="54.5" text-anchor="middle">{{ visualTxt.findMatchFirst }}</text>
                <text class="svg-text-accent svg-anim-find-c2" x="398" y="54.5" text-anchor="middle">{{ visualTxt.findMatch }}</text>
            </g>

            <!-- 过程 2：Ctrl+G 行号跳转框逐字输入 :42 并高亮 42 行 -->
            <g class="svg-anim-goto-bar">
                <rect class="svg-popover" x="206" y="39" width="140" height="24" rx="5"></rect>
                <rect class="svg-kbd" x="212" y="43" width="128" height="16" rx="3"></rect>
                <text class="svg-code-mono-main svg-anim-goto-t0" x="220" y="54">:</text>
                <text class="svg-code-mono-main svg-anim-goto-t1" x="220" y="54">:4</text>
                <text class="svg-code-mono-accent svg-anim-goto-t2" x="220" y="54">:42</text>
                <g class="svg-anim-goto-caret-pos">
                    <rect class="svg-caret svg-anim-goto-caret-blink" x="220" y="45.5" width="1.3" height="11"></rect>
                </g>
            </g>

            <!-- 系统感知按键胶囊（macOS 显示 ⌘+F，Windows 显示 Ctrl+F） -->
            <g class="svg-anim-sc-key-find">
                <rect class="svg-kbd-key" x="358" y="116" width="66" height="22" rx="5"></rect>
                <text class="svg-text-accent" x="391" y="130.5" text-anchor="middle">{{ visualTxt.findShortcut }}</text>
            </g>
            <g class="svg-anim-sc-key-goto">
                <rect class="svg-kbd-key" x="358" y="116" width="66" height="22" rx="5"></rect>
                <text class="svg-text-accent" x="391" y="130.5" text-anchor="middle">{{ visualTxt.gotoShortcut }}</text>
            </g>

            <!-- 过程 3：预览区双击字符串自动复制反馈 -->
            <g class="svg-anim-copied-badge">
                <rect class="svg-pill-success" x="182" y="79" width="68" height="19" rx="9"></rect>
                <text class="svg-text-success" x="216" y="91.5" text-anchor="middle">{{ visualTxt.copiedBadge }}</text>
            </g>

            <circle class="svg-ripple svg-anim-copy-ring1" cx="212" cy="108" r="9"></circle>
            <circle class="svg-ripple svg-anim-copy-ring2" cx="212" cy="108" r="12"></circle>
            <g class="svg-anim-sc-pill-dbl">
                <rect class="svg-action-pill" x="248" y="99" width="38" height="16" rx="8"></rect>
                <text class="svg-action-text" x="267" y="110" text-anchor="middle">{{ visualTxt.dblClickHint }}</text>
            </g>

            <!-- 鼠标指针（双击预览区字符串自动复制） -->
            <g class="svg-cursor svg-anim-sc-cursor">
                <g class="svg-cursor-body svg-anim-sc-press">
                    <path class="svg-cursor-arrow" d="M 0 0 L 0 15.5 L 4.1 11.8 L 7.1 18.6 L 9.7 17.5 L 6.7 10.7 L 12.6 10.7 Z"></path>
                </g>
            </g>
        </svg>

        <!-- 场景 3：鼠标右键（双栏具体 JSON → 双击选中 JWT → 右键点击解析 JWT → 预览区同步展开） -->
        <svg v-else-if="tipId === 'context-menu'" class="tip-svg" viewBox="0 0 460 156" fill="none">
            <rect class="svg-frame-pane" x="20" y="10" width="420" height="136"></rect>

            <!-- 左侧编辑区域（保留原始 JWT Token） -->
            <rect class="svg-header" x="20" y="10" width="204" height="25"></rect>
            <line class="svg-line" x1="20" y1="35" x2="224" y2="35"></line>
            <text class="svg-text-muted" x="32" y="26.5">{{ visualTxt.editorPane }}</text>
            <rect class="svg-gutter" x="20" y="35" width="23" height="111"></rect>
            <line class="svg-line" x1="43" y1="35" x2="43" y2="146"></line>
            <text class="svg-lineno" x="32" y="54" text-anchor="middle">1</text>
            <text class="svg-lineno" x="32" y="73" text-anchor="middle">2</text>
            <text class="svg-lineno" x="32" y="92" text-anchor="middle">3</text>
            <text class="svg-lineno" x="32" y="111" text-anchor="middle">4</text>

            <rect class="svg-selection svg-anim-ctx-select" x="100" y="82.5" width="98" height="13" rx="2"></rect>
            <text class="svg-code-mono" x="50" y="54">{</text>
            <text class="svg-code-mono" x="58" y="73">"id":</text>
            <text class="svg-code-mono-main" x="92" y="73">1024,</text>
            <text class="svg-code-mono" x="58" y="92">"jwt":</text>
            <text class="svg-code-mono-str" x="96" y="92">"eyJhbG.eyJzdW.sig"</text>
            <text class="svg-code-mono" x="50" y="111">}</text>

            <!-- 中间分隔栏与解析同步箭头 -->
            <rect class="svg-divider-col" x="224" y="10" width="12" height="136"></rect>
            <line class="svg-line" x1="224" y1="10" x2="224" y2="146"></line>
            <line class="svg-line" x1="236" y1="10" x2="236" y2="146"></line>
            <g class="svg-anim-ctx-sync-arrow">
                <path class="svg-arrow-path" d="M 226 92 L 234 92"></path>
                <path class="svg-arrow-head" d="M 231 89 L 234.5 92 L 231 95"></path>
            </g>

            <!-- 右侧预览区域：解码 JWT 后就地合并展开 JSON 对象并高亮 -->
            <rect class="svg-header" x="236" y="10" width="204" height="25"></rect>
            <line class="svg-line" x1="236" y1="35" x2="440" y2="35"></line>
            <circle class="svg-btn-primary" cx="246" cy="23" r="3"></circle>
            <text class="svg-text-accent" x="254" y="26.5">{{ visualTxt.previewPane }}</text>
            <g class="svg-anim-ctx-decoded-pill">
                <rect class="svg-pill-success" x="372" y="15" width="60" height="16" rx="8"></rect>
                <text class="svg-text-success" x="402" y="26" text-anchor="middle">{{ visualTxt.ctxDecodedBadge }}</text>
            </g>

            <rect class="svg-gutter" x="236" y="35" width="22" height="111"></rect>
            <line class="svg-line" x1="258" y1="35" x2="258" y2="146"></line>

            <!-- 解析前预览（与左侧一致） -->
            <g class="svg-anim-ctx-val-raw">
                <text class="svg-lineno" x="247" y="54" text-anchor="middle">1</text>
                <text class="svg-lineno" x="247" y="73" text-anchor="middle">2</text>
                <text class="svg-lineno" x="247" y="92" text-anchor="middle">3</text>
                <text class="svg-lineno" x="247" y="111" text-anchor="middle">4</text>
                <text class="svg-code-mono" x="265" y="54">{</text>
                <text class="svg-code-mono" x="273" y="73">"id":</text>
                <text class="svg-code-mono-main" x="307" y="73">1024,</text>
                <text class="svg-code-mono" x="273" y="92">"jwt":</text>
                <text class="svg-code-mono-str" x="311" y="92">"eyJhbG.eyJzdW.sig"</text>
                <text class="svg-code-mono" x="265" y="111">}</text>
            </g>

            <!-- 解析后预览（JWT 展开为 sub/role 结构体并高亮） -->
            <g class="svg-anim-ctx-val-dec">
                <rect class="svg-row-highlight svg-anim-ctx-preview-hi" x="258.5" y="69" width="181.5" height="58"></rect>
                <text class="svg-lineno" x="247" y="48" text-anchor="middle">1</text>
                <text class="svg-lineno" x="247" y="63" text-anchor="middle">2</text>
                <text class="svg-lineno" x="247" y="78" text-anchor="middle">3</text>
                <text class="svg-lineno" x="247" y="93" text-anchor="middle">4</text>
                <text class="svg-lineno" x="247" y="108" text-anchor="middle">5</text>
                <text class="svg-lineno" x="247" y="123" text-anchor="middle">6</text>
                <text class="svg-lineno" x="247" y="138" text-anchor="middle">7</text>
                <text class="svg-code-mono" x="265" y="48">{</text>
                <text class="svg-code-mono" x="273" y="63">"id":</text>
                <text class="svg-code-mono-main" x="307" y="63">1024,</text>
                <text class="svg-code-mono-accent" x="273" y="78">"jwt": {</text>
                <text class="svg-code-mono" x="283" y="93">"sub":</text>
                <text class="svg-code-mono-accent" x="323" y="93">"u_81",</text>
                <text class="svg-code-mono" x="283" y="108">"role":</text>
                <text class="svg-code-mono-accent" x="329" y="108">"admin"</text>
                <text class="svg-code-mono-accent" x="273" y="123">}</text>
                <text class="svg-code-mono" x="265" y="138">}</text>
            </g>
            <rect class="svg-frame-stroke" x="20" y="10" width="420" height="136"></rect>

            <!-- 右键菜单（高亮并点击解析 JWT） -->
            <g class="svg-anim-menu-card">
                <rect class="svg-popover" x="126" y="42" width="108" height="94" rx="6"></rect>
                <rect class="svg-popover-hover svg-anim-ctx-focus" x="131" y="66" width="98" height="20" rx="4"></rect>
                <text class="svg-text-muted" x="140" y="60">{{ visualTxt.ctxBase64Decode }}</text>
                <text class="svg-text-accent" x="140" y="79">{{ visualTxt.ctxJwt }}</text>
                <line class="svg-line" x1="133" y1="87" x2="227" y2="87"></line>
                <text class="svg-text-main" x="140" y="104">{{ visualTxt.ctxSendDiff }}</text>
                <text class="svg-text-main" x="140" y="124">{{ visualTxt.ctxCopyPath }}</text>
            </g>

            <!-- 双击 / 右键 / 单击波纹与提示气泡 -->
            <circle class="svg-ripple svg-anim-ctx-r-dbl1" cx="148" cy="88" r="9"></circle>
            <circle class="svg-ripple svg-anim-ctx-r-dbl2" cx="148" cy="88" r="12"></circle>
            <circle class="svg-ripple-right svg-anim-ctx-r-rclick" cx="148" cy="88" r="10"></circle>
            <circle class="svg-ripple svg-anim-ctx-r-click" cx="176" cy="76" r="9"></circle>

            <g class="svg-anim-ctx-pill-dbl">
                <rect class="svg-action-pill" x="154" y="66" width="38" height="16" rx="8"></rect>
                <text class="svg-action-text" x="173" y="77" text-anchor="middle">{{ visualTxt.dblClickHint }}</text>
            </g>
            <g class="svg-anim-ctx-pill-rclick">
                <rect class="svg-action-pill" x="80" y="62" width="38" height="16" rx="8"></rect>
                <text class="svg-action-text" x="99" y="73" text-anchor="middle">{{ visualTxt.rightClickHint }}</text>
            </g>

            <!-- 鼠标指针（双击选中 JWT → 右键 → 点击解析 JWT） -->
            <g class="svg-cursor svg-anim-ctx-cursor">
                <g class="svg-cursor-body svg-anim-ctx-press">
                    <path class="svg-cursor-arrow" d="M 0 0 L 0 15.5 L 4.1 11.8 L 7.1 18.6 L 9.7 17.5 L 6.7 10.7 L 12.6 10.7 Z"></path>
                </g>
            </g>
        </svg>

        <!-- 场景 4：内容转移（预览区 → 顶栏 ← 按钮 → 编辑区，连同折叠状态一起转移） -->
        <svg v-else-if="tipId === 'transfer'" class="tip-svg" viewBox="0 0 460 156" fill="none">
            <rect class="svg-frame-pane" x="20" y="10" width="420" height="136"></rect>
            <rect class="svg-header" x="20" y="10" width="420" height="26"></rect>
            <line class="svg-line" x1="20" y1="36" x2="440" y2="36"></line>
            <rect class="svg-divider-col" x="219" y="10" width="22" height="136"></rect>
            <line class="svg-line" x1="219" y1="10" x2="219" y2="146"></line>
            <line class="svg-line" x1="241" y1="10" x2="241" y2="146"></line>

            <text class="svg-text-muted" x="34" y="27">{{ visualTxt.editorPane }}</text>
            <text class="svg-text-muted" x="252" y="27">{{ visualTxt.previewPane }}</text>

            <!-- 顶栏中间的 ← 内容转移按钮（与实际工具栏同一高度） -->
            <g class="svg-anim-transfer-btn">
                <circle class="svg-btn-primary" cx="230" cy="23.5" r="9.5"></circle>
                <path class="svg-arrow-on-primary" d="M 234 23.5 L 226 23.5"></path>
                <path class="svg-arrow-on-primary" d="M 229.5 20 L 225.5 23.5 L 229.5 27"></path>
            </g>
            <circle class="svg-ripple svg-anim-transfer-ring" cx="230" cy="23.5" r="11"></circle>

            <!-- 左侧编辑区行号槽与初始未格式化内容 -->
            <rect class="svg-gutter" x="20" y="36" width="27" height="110"></rect>
            <line class="svg-line" x1="47" y1="36" x2="47" y2="146"></line>
            <g class="svg-anim-tr-left-raw">
                <text class="svg-lineno" x="37" y="56" text-anchor="end">1</text>
                <text class="svg-code-mono" x="53" y="56">{&quot;id&quot;:1024,&quot;ok&quot;:true,</text>
                <text class="svg-lineno" x="37" y="74" text-anchor="end">2</text>
                <text class="svg-code-mono" x="53" y="74">&quot;items&quot;:{&quot;a&quot;:1,&quot;b&quot;:2,</text>
                <text class="svg-lineno" x="37" y="92" text-anchor="end">3</text>
                <text class="svg-code-mono" x="53" y="92">&quot;c&quot;:3}}</text>
            </g>

            <!-- 左侧编辑区接收后保留的折叠状态（行号 1,2,3,7,8 + 折叠指示） -->
            <g class="svg-anim-tr-left-folded">
                <rect class="svg-selection svg-anim-tr-fold-hi" x="49" y="79" width="138" height="18" rx="4"></rect>
                <text class="svg-lineno" x="37" y="55" text-anchor="end">1</text>
                <text class="svg-code-mono-main" x="53" y="55">{</text>
                <text class="svg-lineno" x="37" y="73" text-anchor="end">2</text>
                <text class="svg-code-mono" x="61" y="73">&quot;id&quot;: 1024,</text>
                <text class="svg-lineno-accent" x="37" y="91" text-anchor="end">3</text>
                <text class="svg-lineno-accent" x="40.5" y="91">&rsaquo;</text>
                <text class="svg-code-mono-accent" x="61" y="91">&quot;items&quot;: {</text>
                <rect class="svg-pill-accent" x="119" y="80" width="46" height="15" rx="3.5"></rect>
                <text class="svg-text-accent" x="142" y="90.5" text-anchor="middle">{{ visualTxt.foldSummary }}</text>
                <text class="svg-code-mono" x="169" y="91">},</text>
                <text class="svg-lineno" x="37" y="109" text-anchor="end">7</text>
                <text class="svg-code-mono" x="61" y="109">&quot;ok&quot;: true</text>
                <text class="svg-lineno" x="37" y="127" text-anchor="end">8</text>
                <text class="svg-code-mono-main" x="53" y="127">}</text>
            </g>

            <!-- 右侧预览区行号槽与已折叠的 JSON 内容（1,2,3,7,8） -->
            <rect class="svg-gutter" x="241" y="36" width="26" height="110"></rect>
            <line class="svg-line" x1="267" y1="36" x2="267" y2="146"></line>
            <g class="svg-anim-transfer-source">
                <text class="svg-lineno" x="257" y="55" text-anchor="end">1</text>
                <text class="svg-code-mono-main" x="273" y="55">{</text>
                <text class="svg-lineno" x="257" y="73" text-anchor="end">2</text>
                <text class="svg-code-mono" x="281" y="73">&quot;id&quot;: 1024,</text>
                <text class="svg-lineno-accent" x="257" y="91" text-anchor="end">3</text>
                <text class="svg-lineno-accent" x="260.5" y="91">&rsaquo;</text>
                <text class="svg-code-mono-accent" x="281" y="91">&quot;items&quot;: {</text>
                <rect class="svg-pill-accent" x="339" y="80" width="46" height="15" rx="3.5"></rect>
                <text class="svg-text-accent" x="362" y="90.5" text-anchor="middle">{{ visualTxt.foldSummary }}</text>
                <text class="svg-code-mono" x="389" y="91">},</text>
                <text class="svg-lineno" x="257" y="109" text-anchor="end">7</text>
                <text class="svg-code-mono" x="281" y="109">&quot;ok&quot;: true</text>
                <text class="svg-lineno" x="257" y="127" text-anchor="end">8</text>
                <text class="svg-code-mono-main" x="273" y="127">}</text>
            </g>
            <rect class="svg-frame-stroke" x="20" y="10" width="420" height="136"></rect>

            <!-- 转移中的完整折叠数据浮层 -->
            <g class="svg-anim-transfer-fly">
                <rect class="svg-fly-card" x="243" y="41" width="191" height="96" rx="6"></rect>
                <text class="svg-lineno" x="257" y="55" text-anchor="end">1</text>
                <text class="svg-code-mono-main" x="273" y="55">{</text>
                <text class="svg-lineno" x="257" y="73" text-anchor="end">2</text>
                <text class="svg-code-mono" x="281" y="73">&quot;id&quot;: 1024,</text>
                <text class="svg-lineno-accent" x="257" y="91" text-anchor="end">3</text>
                <text class="svg-lineno-accent" x="260.5" y="91">&rsaquo;</text>
                <text class="svg-code-mono-accent" x="281" y="91">&quot;items&quot;: {</text>
                <rect class="svg-pill-accent" x="339" y="80" width="46" height="15" rx="3.5"></rect>
                <text class="svg-text-accent" x="362" y="90.5" text-anchor="middle">{{ visualTxt.foldSummary }}</text>
                <text class="svg-code-mono" x="389" y="91">},</text>
                <text class="svg-lineno" x="257" y="109" text-anchor="end">7</text>
                <text class="svg-code-mono" x="281" y="109">&quot;ok&quot;: true</text>
                <text class="svg-lineno" x="257" y="127" text-anchor="end">8</text>
                <text class="svg-code-mono-main" x="273" y="127">}</text>
            </g>

            <!-- 鼠标指针（移动到顶栏 ← 按钮并点击） -->
            <g class="svg-cursor svg-anim-tr-cursor">
                <g class="svg-cursor-body svg-anim-tr-press">
                    <path class="svg-cursor-arrow" d="M 0 0 L 0 15.5 L 4.1 11.8 L 7.1 18.6 L 9.7 17.5 L 6.7 10.7 L 12.6 10.7 Z"></path>
                </g>
            </g>
        </svg>

        <!-- 场景 5：拖动分隔线调比例 → 双击编辑区标题栏全宽 → 再次双击恢复 50:50 -->
        <svg v-else class="tip-svg" viewBox="0 0 460 156" fill="none">
            <defs>
                <clipPath :id="layoutClipId">
                    <rect x="24" y="10" width="412" height="136"></rect>
                </clipPath>
            </defs>
            <rect class="svg-frame-pane" x="24" y="10" width="412" height="136"></rect>

            <g :clip-path="`url(#${layoutClipId})`">
                <!-- 左侧编辑区铺满底图，由右侧滑动分组动态遮罩显示当前宽度 -->
                <rect class="svg-header" x="24" y="10" width="412" height="27"></rect>
                <line class="svg-line" x1="24" y1="37" x2="436" y2="37"></line>
                <text class="svg-text-muted" x="38" y="27">{{ visualTxt.editorPane }}</text>
                <text class="svg-code-mono-main" x="38" y="55">{</text>
                <text class="svg-code-mono" x="48" y="73">&quot;id&quot;: 1024,</text>
                <text class="svg-code-mono-str" x="48" y="91">&quot;tag&quot;: &quot;json&quot;,</text>
                <text class="svg-code-mono" x="48" y="109">&quot;ok&quot;: true</text>
                <text class="svg-code-mono-main" x="38" y="127">}</text>

                <!-- 中间分隔线、左侧比例角标与右侧预览区（整体随拖动/展开同步平移） -->
                <g class="svg-anim-layout-right">
                    <!-- 编辑区实时比例角标（随分隔线紧邻左栏右缘，100% 时停在右边缘） -->
                    <g class="svg-anim-lay-b50">
                        <rect class="svg-pill-muted" x="176" y="15" width="40" height="17" rx="8.5"></rect>
                        <text class="svg-text-muted" x="196" y="26.5" text-anchor="middle">{{ visualTxt.ratioHalf }}</text>
                    </g>
                    <g class="svg-anim-lay-b35">
                        <rect class="svg-pill-accent" x="176" y="15" width="40" height="17" rx="8.5"></rect>
                        <text class="svg-text-accent" x="196" y="26.5" text-anchor="middle">35%</text>
                    </g>
                    <g class="svg-anim-lay-b65">
                        <rect class="svg-pill-accent" x="176" y="15" width="40" height="17" rx="8.5"></rect>
                        <text class="svg-text-accent" x="196" y="26.5" text-anchor="middle">65%</text>
                    </g>
                    <g class="svg-anim-lay-b100">
                        <rect class="svg-pill-accent" x="176" y="15" width="40" height="17" rx="8.5"></rect>
                        <text class="svg-text-accent" x="196" y="26.5" text-anchor="middle">{{ visualTxt.ratioFull }}</text>
                    </g>

                    <!-- 右侧预览区遮罩背景与分隔线把手 -->
                    <rect class="svg-frame-pane" x="224" y="10" width="412" height="136"></rect>
                    <rect class="svg-divider-col" x="224" y="10" width="12" height="136"></rect>
                    <line class="svg-line" x1="224" y1="10" x2="224" y2="146"></line>
                    <line class="svg-line" x1="236" y1="10" x2="236" y2="146"></line>
                    <rect class="svg-code-dim" x="228.5" y="68" width="3" height="20" rx="1.5"></rect>

                    <!-- 右侧预览区标题与具体 JSON 数据 -->
                    <rect class="svg-header" x="236" y="10" width="412" height="27"></rect>
                    <line class="svg-line" x1="236" y1="37" x2="648" y2="37"></line>
                    <text class="svg-text-muted" x="250" y="27">{{ visualTxt.previewPane }}</text>
                    <text class="svg-code-mono-main" x="250" y="55">{</text>
                    <text class="svg-code-mono" x="260" y="73">&quot;id&quot;: 1024,</text>
                    <text class="svg-code-mono-str" x="260" y="91">&quot;tag&quot;: &quot;json&quot;,</text>
                    <text class="svg-code-mono" x="260" y="109">&quot;ok&quot;: true</text>
                    <text class="svg-code-mono-main" x="250" y="127">}</text>
                </g>
            </g>

            <rect class="svg-frame-stroke" x="24" y="10" width="412" height="136"></rect>

            <!-- 双击编辑区标题栏波纹（展开 100% 与恢复 50% 两次触发） -->
            <circle class="svg-ripple svg-anim-header-dbl1" cx="122" cy="23.5" r="9"></circle>
            <circle class="svg-ripple svg-anim-header-dbl2" cx="122" cy="23.5" r="12"></circle>

            <!-- 拖动提示角标（跟随分隔线一起左移/右移/回中） -->
            <g class="svg-anim-lay-pill-drag">
                <rect class="svg-action-pill" x="211" y="94" width="38" height="16" rx="8"></rect>
                <text class="svg-action-text" x="230" y="105" text-anchor="middle">{{ visualTxt.dragHint }}</text>
            </g>

            <!-- 双击编辑区标题栏提示角标 -->
            <g class="svg-anim-lay-pill-header">
                <rect class="svg-action-pill" x="136" y="34" width="38" height="16" rx="8"></rect>
                <text class="svg-action-text" x="155" y="45" text-anchor="middle">{{ visualTxt.dblClickHint }}</text>
            </g>

            <!-- 鼠标指针（拖动分隔线左→右→中 → 双击编辑区 Header 全宽 → 再双击 Header 复位） -->
            <g class="svg-cursor svg-anim-lay-cursor">
                <g class="svg-cursor-body svg-anim-lay-press">
                    <path class="svg-cursor-arrow" d="M 0 0 L 0 15.5 L 4.1 11.8 L 7.1 18.6 L 9.7 17.5 L 6.7 10.7 L 12.6 10.7 Z"></path>
                </g>
            </g>
        </svg>
    </div>
</template>

<script setup lang="ts">
import { computed, useId } from 'vue';

import { getTipVisualTxt, type UsageTipId } from '../utils/i18n/tips';

const props = withDefaults(
    defineProps<{
        tipId: UsageTipId;
        locale?: 'zh' | 'en';
        isMac?: boolean;
    }>(),
    {
        locale: 'zh',
        isMac: false,
    },
);

const layoutClipId = `${useId().replace(/:/g, '')}-layout-clip`;
const visualTxt = computed(() => getTipVisualTxt(props.locale, props.isMac));

const deleteFrames = computed((): readonly [string, string, string] => {
    const chars = Array.from(visualTxt.value.duplicateTab);
    if (chars.length <= 3) {
        return [visualTxt.value.duplicateTab, chars.slice(0, 2).join(''), chars[0] ?? ''];
    }
    return [
        visualTxt.value.duplicateTab,
        chars.slice(0, Math.ceil((chars.length * 2) / 3)).join('').trimEnd(),
        chars[0] ?? '',
    ];
});

const typeFrames = computed((): readonly [string, string, string, string] => {
    const chars = Array.from(visualTxt.value.renamedTab);
    const total = chars.length;
    return [
        chars.slice(0, Math.max(1, Math.round(total * 0.25))).join(''),
        chars.slice(0, Math.max(2, Math.round(total * 0.5))).join(''),
        chars.slice(0, Math.max(3, Math.round(total * 0.75))).join(''),
        visualTxt.value.renamedTab,
    ];
});
</script>

<style scoped>
@layer dialogs {
.tip-illustration {
    width: 100%;
    height: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
    user-select: none;
    --tip-caret-del0: 30px;
    --tip-caret-del1: 20px;
    --tip-caret-del2: 7px;
    --tip-caret-type1: 11px;
    --tip-caret-type2: 21px;
    --tip-caret-type3: 31px;
    --tip-caret-type4: 41px;
}
.tip-illustration[data-tip-locale='en'] {
    --tip-caret-del0: 34px;
    --tip-caret-del1: 23px;
    --tip-caret-del2: 7px;
    --tip-caret-type1: 11px;
    --tip-caret-type2: 26px;
    --tip-caret-type3: 35px;
    --tip-caret-type4: 46px;
}
.tip-svg {
    width: 100%;
    height: 142px;
    max-width: 460px;
    display: block;
    font-family: var(--json-tool-font-ui, sans-serif);
}
.svg-frame-pane {
    fill: var(--json-tool-surface);
}
.svg-frame-stroke {
    fill: none;
    stroke: var(--json-tool-border);
    stroke-width: 1.5;
    pointer-events: none;
}
.svg-frame-accent {
    fill: var(--json-tool-surface);
    stroke: var(--json-tool-accent-soft-border);
    stroke-width: 1.5;
}
.svg-sidebar,
.svg-gutter,
.svg-divider-col {
    fill: var(--json-tool-surface-soft);
}
.svg-header {
    fill: var(--json-tool-surface-raised, var(--json-tool-surface-soft));
}
.svg-divider-v {
    fill: var(--json-tool-border);
}
.svg-line {
    stroke: var(--json-tool-border);
    stroke-width: 1;
}
.svg-btn-soft {
    fill: var(--json-tool-surface);
    stroke: var(--json-tool-border);
    stroke-width: 1;
}
.svg-tab-active {
    fill: var(--json-tool-accent-soft-bg);
    stroke: var(--json-tool-accent-soft-border);
    stroke-width: 1;
}
.svg-tab-editing {
    fill: var(--json-tool-surface);
    stroke: var(--theme-accent, var(--el-color-primary));
    stroke-width: 1.4;
}
.svg-tab-dragging {
    fill: var(--json-tool-surface);
    stroke: var(--theme-accent, var(--el-color-primary));
    stroke-width: 1.5;
    filter: drop-shadow(0 3px 6px color-mix(in srgb, var(--json-tool-text) 20%, transparent));
}
.svg-drop-line {
    stroke: var(--theme-accent, var(--el-color-primary));
    stroke-width: 2;
    stroke-linecap: round;
    opacity: 0;
}
.svg-tab-idle {
    fill: transparent;
}
.svg-trash-icon {
    stroke: var(--theme-danger, var(--el-color-danger));
    stroke-width: 1.15;
    stroke-linecap: round;
    stroke-linejoin: round;
    opacity: 0.78;
}
.svg-menu-icon {
    stroke: var(--json-tool-text-muted);
    stroke-width: 1.15;
    stroke-linecap: round;
    stroke-linejoin: round;
}
.svg-menu-icon-accent {
    stroke: var(--json-tool-accent-soft-fg);
    stroke-width: 1.15;
    stroke-linecap: round;
    stroke-linejoin: round;
}
.svg-caret {
    fill: var(--theme-accent, var(--el-color-primary));
}
.svg-code-dim {
    fill: var(--json-tool-border-strong, var(--json-tool-border));
    opacity: 0.58;
}
.svg-code-accent {
    fill: var(--theme-accent, var(--el-color-primary));
    opacity: 0.72;
}
.svg-code-match {
    fill: var(--theme-warning, var(--el-color-warning));
    opacity: 0.34;
}
.svg-code-match-active {
    fill: var(--theme-warning, var(--el-color-warning));
    stroke: var(--theme-warning, var(--el-color-warning));
    stroke-width: 1;
    opacity: 0;
}
.svg-kbd-key {
    fill: var(--json-tool-surface);
    stroke: var(--json-tool-accent-soft-border);
    stroke-width: 1.3;
    filter: drop-shadow(0 1.5px 2px color-mix(in srgb, var(--json-tool-text) 16%, transparent));
}
.svg-selection {
    fill: var(--json-tool-accent-soft-bg);
    stroke: var(--json-tool-accent-soft-border);
    stroke-width: 1;
}
.svg-row-highlight {
    fill: var(--json-tool-accent-soft-bg);
    opacity: 0.65;
}
.svg-popover {
    fill: var(--json-tool-surface);
    stroke: var(--json-tool-border-strong, var(--json-tool-border));
    stroke-width: 1.25;
}
.svg-popover-hover {
    fill: var(--json-tool-accent-soft-bg);
}
.svg-kbd {
    fill: var(--json-tool-code-bg);
    stroke: var(--json-tool-border);
    stroke-width: 1;
}
.svg-pill-accent {
    fill: var(--json-tool-accent-soft-bg);
    stroke: var(--json-tool-accent-soft-border);
    stroke-width: 1;
}
.svg-pill-muted {
    fill: var(--json-tool-surface);
    stroke: var(--json-tool-border);
    stroke-width: 1;
}
.svg-pill-success {
    fill: color-mix(in srgb, var(--theme-success, var(--el-color-success)) 16%, var(--json-tool-surface));
    stroke: color-mix(in srgb, var(--theme-success, var(--el-color-success)) 45%, var(--json-tool-border));
    stroke-width: 1;
}
.svg-btn-primary {
    fill: var(--theme-accent, var(--el-color-primary));
}
.svg-arrow-on-primary {
    stroke: var(--theme-on-accent, var(--el-color-white));
    stroke-width: 1.8;
    stroke-linecap: round;
    stroke-linejoin: round;
}
.svg-arrow-path,
.svg-arrow-head {
    stroke: var(--theme-accent, var(--el-color-primary));
    stroke-width: 1.6;
    stroke-linecap: round;
    stroke-linejoin: round;
}
.svg-fly-card {
    fill: var(--json-tool-surface);
    stroke: var(--theme-accent, var(--el-color-primary));
    stroke-width: 1.4;
}
.svg-ripple {
    fill: none;
    stroke: var(--theme-accent, var(--el-color-primary));
    stroke-width: 1.8;
    opacity: 0;
}
.svg-ripple-right {
    fill: none;
    stroke: var(--theme-accent, var(--el-color-primary));
    stroke-width: 1.6;
    stroke-dasharray: 3 2;
    opacity: 0;
}
.svg-action-pill {
    fill: var(--json-tool-surface);
    stroke: var(--json-tool-accent-soft-border);
    stroke-width: 1;
}
.svg-action-text {
    fill: var(--json-tool-accent-soft-fg);
    font-size: 9px;
    font-weight: 600;
}
.svg-cursor {
    pointer-events: none;
}
.svg-cursor-body {
    transform-origin: 0 0;
}
.svg-cursor-arrow {
    fill: var(--json-tool-surface);
    stroke: var(--json-tool-text);
    stroke-width: 1.5;
    stroke-linejoin: round;
    filter: drop-shadow(0 1.5px 2px color-mix(in srgb, var(--json-tool-text) 24%, transparent));
}
.svg-text-main {
    fill: var(--json-tool-text);
    font-size: 10.5px;
    font-weight: 500;
}
.svg-text-muted {
    fill: var(--json-tool-text-muted);
    font-size: 10px;
    font-weight: 500;
}
.svg-text-micro {
    fill: var(--json-tool-text-muted);
    font-size: 9px;
    font-weight: 500;
}
.svg-text-accent {
    fill: var(--json-tool-accent-soft-fg);
    font-size: 10px;
    font-weight: 600;
}
.svg-text-success {
    fill: var(--theme-success, var(--el-color-success));
    font-size: 10px;
    font-weight: 600;
}
.svg-text-danger {
    fill: var(--theme-danger, var(--el-color-danger));
    font-size: 10px;
    font-weight: 500;
}
.svg-lineno {
    fill: var(--json-tool-text-muted);
    font-size: 9.5px;
    font-family: var(--json-tool-font-mono, monospace);
}
.svg-lineno-accent {
    fill: var(--json-tool-accent-soft-fg);
    font-size: 9.5px;
    font-weight: 700;
    font-family: var(--json-tool-font-mono, monospace);
}
.svg-code-mono,
.svg-code-mono-accent,
.svg-code-mono-str,
.svg-code-mono-main {
    font-size: 9.5px;
    font-family: var(--json-tool-font-mono, monospace);
}
.svg-code-mono {
    fill: var(--json-tool-text-muted);
}
.svg-code-mono-str {
    fill: var(--json-tool-accent-soft-fg);
    font-weight: 500;
}
.svg-code-mono-main {
    fill: var(--json-tool-text);
    font-weight: 600;
}
.svg-code-mono-accent {
    fill: var(--json-tool-accent-soft-fg);
    font-weight: 600;
}

/* 动画 1：侧边栏标签页全流程（新建 2 → 右键复制 → 双击副本逐字删旧输新 → 按住拖动排序） */
.svg-anim-tabs-cursor { animation: tip-tabs-cursor 15s cubic-bezier(0.25, 0.1, 0.25, 1) infinite; }
.svg-anim-tabs-press { animation: tip-tabs-press 15s ease-in-out infinite; }
.svg-anim-tabs-newbtn { animation: tip-tabs-newbtn 15s ease-in-out infinite; }
.svg-anim-tabs-t1 { animation: tip-tabs-t1 15s cubic-bezier(0.4, 0, 0.2, 1) infinite; }
.svg-anim-tabs-t1-active { animation: tip-tabs-t1-active 15s ease-in-out infinite; }
.svg-anim-tabs-t1-trash { animation: tip-tabs-t1-trash 15s ease-in-out infinite; }
.svg-anim-tabs-t2 { animation: tip-tabs-t2 15s cubic-bezier(0.4, 0, 0.2, 1) infinite; }
.svg-anim-tabs-t2-active { animation: tip-tabs-t2-active 15s ease-in-out infinite; }
.svg-anim-tabs-t3 { animation: tip-tabs-t3 15s cubic-bezier(0.4, 0, 0.2, 1) infinite; }
.svg-anim-tabs-t3-edit { animation: tip-tabs-t3-edit 15s ease-in-out infinite; }
.svg-anim-tabs-t3-drag { animation: tip-tabs-t3-drag 15s ease-in-out infinite; }
.svg-anim-tabs-dropline { animation: tip-tabs-dropline 15s ease-in-out infinite; }
.svg-anim-del-0 { animation: tip-del-0 15s steps(1, end) infinite; }
.svg-anim-del-1 { animation: tip-del-1 15s steps(1, end) infinite; }
.svg-anim-del-2 { animation: tip-del-2 15s steps(1, end) infinite; }
.svg-anim-type-1 { animation: tip-type-1 15s steps(1, end) infinite; }
.svg-anim-type-2 { animation: tip-type-2 15s steps(1, end) infinite; }
.svg-anim-type-3 { animation: tip-type-3 15s steps(1, end) infinite; }
.svg-anim-type-4 { animation: tip-type-4 15s steps(1, end) infinite; }
.svg-anim-caret-pos { animation: tip-caret-pos 15s steps(1, end) infinite; }
.svg-anim-caret-blink { animation: tip-caret-blink 15s steps(1, end) infinite; }
.svg-anim-ctx-pop { transform-origin: 104px 86px; animation: tip-ctx-pop 15s ease-in-out infinite; }
.svg-anim-ctx-hover { animation: tip-ctx-hover 15s ease-in-out infinite; }
.svg-anim-save-pill { animation: tip-save-pill 15s ease-in-out infinite; }
.svg-anim-tabs-r-new { transform-origin: 82px 25px; animation: tip-tabs-r-new 15s ease-out infinite; }
.svg-anim-tabs-r-rclick { transform-origin: 78px 88px; animation: tip-tabs-r-rclick 15s ease-out infinite; }
.svg-anim-tabs-r-dup { transform-origin: 154px 114px; animation: tip-tabs-r-dup 15s ease-out infinite; }
.svg-anim-tabs-r-dbl1 { transform-origin: 72px 117px; animation: tip-tabs-r-dbl1 15s ease-out infinite; }
.svg-anim-tabs-r-dbl2 { transform-origin: 72px 117px; animation: tip-tabs-r-dbl2 15s ease-out infinite; }
.svg-anim-tabs-pill-rclick { animation: tip-tabs-pill-rclick 15s ease-out infinite; }
.svg-anim-tabs-pill-dbl { animation: tip-tabs-pill-dbl 15s ease-out infinite; }
.svg-anim-tabs-pill-drag { animation: tip-tabs-pill-drag 15s ease-out infinite; }

/* 动画 2：快捷键（搜索键入匹配 → Ctrl+G 跳行定位 → 预览区双击字符串复制） */
.svg-anim-sc-key-find { transform-origin: 391px 127px; animation: tip-sc-key-find 14s ease-in-out infinite; }
.svg-anim-sc-key-goto { transform-origin: 391px 127px; animation: tip-sc-key-goto 14s ease-in-out infinite; }
.svg-anim-find-bar { animation: tip-find-bar 14s ease-in-out infinite; }
.svg-anim-find-t1 { animation: tip-find-t1 14s steps(1, end) infinite; }
.svg-anim-find-t2 { animation: tip-find-t2 14s steps(1, end) infinite; }
.svg-anim-find-t3 { animation: tip-find-t3 14s steps(1, end) infinite; }
.svg-anim-find-caret-pos { animation: tip-find-caret-pos 14s steps(1, end) infinite; }
.svg-anim-find-caret-blink { animation: tip-find-caret-blink 14s steps(1, end) infinite; }
.svg-anim-find-c1 { animation: tip-find-c1 14s steps(1, end) infinite; }
.svg-anim-find-c2 { animation: tip-find-c2 14s steps(1, end) infinite; }
.svg-anim-match-a { animation: tip-match-a 14s ease-in-out infinite; }
.svg-anim-match-b { animation: tip-match-b 14s ease-in-out infinite; }
.svg-anim-match-a-active { animation: tip-match-a-active 14s ease-in-out infinite; }
.svg-anim-match-b-active { animation: tip-match-b-active 14s ease-in-out infinite; }
.svg-anim-goto-bar { animation: tip-goto-bar 14s ease-in-out infinite; }
.svg-anim-goto-t0 { animation: tip-goto-t0 14s steps(1, end) infinite; }
.svg-anim-goto-t1 { animation: tip-goto-t1 14s steps(1, end) infinite; }
.svg-anim-goto-t2 { animation: tip-goto-t2 14s steps(1, end) infinite; }
.svg-anim-goto-caret-pos { animation: tip-goto-caret-pos 14s steps(1, end) infinite; }
.svg-anim-goto-caret-blink { animation: tip-goto-caret-blink 14s steps(1, end) infinite; }
.svg-anim-line42-bg { animation: tip-line42-bg 14s ease-in-out infinite; }
.svg-anim-line42-num { animation: tip-line42-num 14s ease-in-out infinite; }
.svg-anim-line42-caret { animation: tip-line42-caret 14s steps(1, end) infinite; }
.svg-anim-copy-ring1 { transform-origin: 212px 108px; animation: tip-copy-ring1 14s ease-out infinite; }
.svg-anim-copy-ring2 { transform-origin: 212px 108px; animation: tip-copy-ring2 14s ease-out infinite; }
.svg-anim-dbl-select { animation: tip-dbl-select 14s ease-in-out infinite; }
.svg-anim-copied-badge { animation: tip-copied-badge 14s ease-in-out infinite; }
.svg-anim-sc-cursor { animation: tip-sc-cursor 14s cubic-bezier(0.25, 0.1, 0.25, 1) infinite; }
.svg-anim-sc-press { animation: tip-sc-press 14s ease-in-out infinite; }
.svg-anim-sc-pill-dbl { animation: tip-sc-pill-dbl 14s ease-out infinite; }

/* 动画 3：鼠标右键（双栏展示 → 双击选中 JWT → 右键点击解析 JWT → 预览区同步展开） */
.svg-anim-ctx-select { animation: tip-ctx-select 11s ease-in-out infinite; }
.svg-anim-menu-card { transform-origin: 126px 86px; animation: tip-menu-card 11s ease-in-out infinite; }
.svg-anim-ctx-focus { animation: tip-ctx-focus 11s ease-in-out infinite; }
.svg-anim-ctx-val-raw { animation: tip-ctx-val-raw 11s steps(1, end) infinite; }
.svg-anim-ctx-val-dec { animation: tip-ctx-val-dec 11s steps(1, end) infinite; }
.svg-anim-ctx-sync-arrow { animation: tip-ctx-sync-arrow 11s ease-in-out infinite; }
.svg-anim-ctx-preview-hi { animation: tip-ctx-preview-hi 11s ease-in-out infinite; }
.svg-anim-ctx-decoded-pill { animation: tip-ctx-decoded-pill 11s ease-out infinite; }
.svg-anim-ctx-cursor { animation: tip-ctx-cursor 11s cubic-bezier(0.25, 0.1, 0.25, 1) infinite; }
.svg-anim-ctx-press { animation: tip-ctx-press 11s ease-in-out infinite; }
.svg-anim-ctx-r-dbl1 { transform-origin: 148px 88px; animation: tip-ctx-r-dbl1 11s ease-out infinite; }
.svg-anim-ctx-r-dbl2 { transform-origin: 148px 88px; animation: tip-ctx-r-dbl2 11s ease-out infinite; }
.svg-anim-ctx-r-rclick { transform-origin: 148px 88px; animation: tip-ctx-r-rclick 11s ease-out infinite; }
.svg-anim-ctx-r-click { transform-origin: 176px 76px; animation: tip-ctx-r-click 11s ease-out infinite; }
.svg-anim-ctx-pill-dbl { animation: tip-ctx-pill-dbl 11s ease-out infinite; }
.svg-anim-ctx-pill-rclick { animation: tip-ctx-pill-rclick 11s ease-out infinite; }

/* 动画 4：内容转移 */
.svg-anim-transfer-btn { transform-origin: 230px 23.5px; animation: tip-btn-press 8.5s ease-in-out infinite; }
.svg-anim-transfer-ring { transform-origin: 230px 23.5px; animation: tip-transfer-ring 8.5s ease-out infinite; }
.svg-anim-transfer-source { animation: tip-transfer-source 8.5s ease-in-out infinite; }
.svg-anim-tr-left-raw { animation: tip-tr-left-raw 8.5s ease-in-out infinite; }
.svg-anim-tr-left-folded { animation: tip-tr-left-folded 8.5s ease-in-out infinite; }
.svg-anim-tr-fold-hi { animation: tip-tr-fold-hi 8.5s ease-in-out infinite; }
.svg-anim-transfer-fly { animation: tip-transfer-fly 8.5s cubic-bezier(0.22, 1, 0.36, 1) infinite; }
.svg-anim-tr-cursor { animation: tip-tr-cursor 8.5s cubic-bezier(0.25, 0.1, 0.25, 1) infinite; }
.svg-anim-tr-press { animation: tip-tr-press 8.5s ease-in-out infinite; }

/* 动画 5：视图比例 */
.svg-anim-layout-right { animation: tip-layout-slide 13s ease-in-out infinite; }
.svg-anim-lay-b50 { animation: tip-lay-b50 13s ease-in-out infinite; }
.svg-anim-lay-b35 { animation: tip-lay-b35 13s ease-in-out infinite; }
.svg-anim-lay-b65 { animation: tip-lay-b65 13s ease-in-out infinite; }
.svg-anim-lay-b100 { animation: tip-lay-b100 13s ease-in-out infinite; }
.svg-anim-header-dbl1 { transform-origin: 122px 23.5px; animation: tip-header-dbl1 13s ease-out infinite; }
.svg-anim-header-dbl2 { transform-origin: 122px 23.5px; animation: tip-header-dbl2 13s ease-out infinite; }
.svg-anim-lay-cursor { animation: tip-lay-cursor 13s ease-in-out infinite; }
.svg-anim-lay-press { animation: tip-lay-press 13s ease-in-out infinite; }
.svg-anim-lay-pill-drag { animation: tip-lay-pill-drag 13s ease-in-out infinite; }
.svg-anim-lay-pill-header { animation: tip-lay-pill-header 13s ease-out infinite; }

/* Keyframes：场景 1 */
@keyframes tip-tabs-cursor {
    0% { opacity: 0; transform: translate(168px, 46px); }
    2.5% { opacity: 1; transform: translate(154px, 42px); }
    6.5%, 10.5% { opacity: 1; transform: translate(82px, 25px); }
    17%, 22% { opacity: 1; transform: translate(78px, 88px); }
    27%, 32% { opacity: 1; transform: translate(154px, 114px); }
    38%, 44% { opacity: 1; transform: translate(72px, 117px); }
    47.5%, 67.5% { opacity: 1; transform: translate(116px, 134px); }
    72%, 75.5% { opacity: 1; transform: translate(78px, 117px); }
    84.5%, 87.5% { opacity: 1; transform: translate(78px, 59px); }
    91%, 95% { opacity: 1; transform: translate(118px, 72px); }
    98%, 100% { opacity: 0; transform: translate(118px, 72px); }
}
@keyframes tip-tabs-press {
    0%, 7.5%, 10%, 18.5%, 21%, 28%, 30.5%, 39.2%, 40.9%, 41.5%, 43.3%, 73%, 87%, 100% {
        transform: scale(1) translate(0, 0);
    }
    8.5% { transform: scale(0.82) translate(0.5px, 1px); }
    19.5% { transform: scale(0.82) translate(0.5px, 1px); }
    29% { transform: scale(0.82) translate(0.5px, 1px); }
    40% { transform: scale(0.8) translate(0.5px, 1px); }
    42.3% { transform: scale(0.8) translate(0.5px, 1px); }
    74.5%, 85.5% { transform: scale(0.84) translate(0.5px, 1px); }
}
@keyframes tip-tabs-newbtn {
    0%, 7.2%, 10.5%, 100% { stroke: var(--json-tool-border); fill: var(--json-tool-surface); }
    7.8%, 9.5% { stroke: var(--theme-accent, var(--el-color-primary)); fill: var(--json-tool-accent-soft-bg); }
}
@keyframes tip-tabs-t1 {
    0%, 80.5% { transform: translateY(0); }
    84.5%, 95.5% { transform: translateY(29px); }
    98.5%, 100% { transform: translateY(0); }
}
@keyframes tip-tabs-t1-active {
    0%, 10% { opacity: 1; }
    11.5%, 96% { opacity: 0; }
    99%, 100% { opacity: 1; }
}
@keyframes tip-tabs-t1-trash {
    0%, 10% { stroke: var(--json-tool-text-muted); opacity: 0.34; }
    13.5%, 96% { stroke: var(--theme-danger, var(--el-color-danger)); opacity: 0.78; }
    98.5%, 100% { stroke: var(--json-tool-text-muted); opacity: 0.34; }
}
@keyframes tip-tabs-t2 {
    0%, 10% { opacity: 0; transform: translateY(-6px); }
    13.5%, 76.5% { opacity: 1; transform: translateY(0); }
    80.5%, 95.5% { opacity: 1; transform: translateY(29px); }
    98.5%, 100% { opacity: 0; transform: translateY(-4px); }
}
@keyframes tip-tabs-t2-active {
    0%, 10%, 32%, 100% { opacity: 0; }
    11%, 31.5% { opacity: 1; }
}
@keyframes tip-tabs-t3 {
    0%, 31% { opacity: 0; transform: translate(0, -6px); }
    34.5%, 73.5% { opacity: 1; transform: translate(0, 0); }
    75.5% { opacity: 1; transform: translate(2px, -2px); }
    84.5% { opacity: 1; transform: translate(2px, -58px); }
    87%, 95.5% { opacity: 1; transform: translate(0, -58px); }
    98.5%, 100% { opacity: 0; transform: translate(0, -58px); }
}
@keyframes tip-tabs-t3-edit {
    0%, 43.5%, 69%, 100% { opacity: 0; }
    44%, 68.5% { opacity: 1; }
}
@keyframes tip-tabs-t3-drag {
    0%, 73.5%, 87%, 100% { opacity: 0; }
    75%, 85.5% { opacity: 1; }
}
@keyframes tip-tabs-dropline {
    0%, 80%, 87%, 100% { opacity: 0; }
    82%, 85.5% { opacity: 1; }
}
@keyframes tip-del-0 {
    0% { opacity: 0; }
    31% { opacity: 1; }
    47%, 100% { opacity: 0; }
}
@keyframes tip-del-1 {
    0% { opacity: 0; }
    47% { opacity: 1; }
    49.5%, 100% { opacity: 0; }
}
@keyframes tip-del-2 {
    0% { opacity: 0; }
    49.5% { opacity: 1; }
    52%, 100% { opacity: 0; }
}
@keyframes tip-type-1 {
    0% { opacity: 0; }
    54.5% { opacity: 1; }
    57.5%, 100% { opacity: 0; }
}
@keyframes tip-type-2 {
    0% { opacity: 0; }
    57.5% { opacity: 1; }
    60.5%, 100% { opacity: 0; }
}
@keyframes tip-type-3 {
    0% { opacity: 0; }
    60.5% { opacity: 1; }
    63.5%, 100% { opacity: 0; }
}
@keyframes tip-type-4 {
    0% { opacity: 0; }
    63.5% { opacity: 1; }
    98.5%, 100% { opacity: 0; }
}
@keyframes tip-caret-pos {
    0%, 44% { transform: translateX(var(--tip-caret-del0)); }
    47% { transform: translateX(var(--tip-caret-del1)); }
    49.5% { transform: translateX(var(--tip-caret-del2)); }
    52% { transform: translateX(0); }
    54.5% { transform: translateX(var(--tip-caret-type1)); }
    57.5% { transform: translateX(var(--tip-caret-type2)); }
    60.5% { transform: translateX(var(--tip-caret-type3)); }
    63.5%, 100% { transform: translateX(var(--tip-caret-type4)); }
}
@keyframes tip-caret-blink {
    0% { opacity: 0; }
    44% { opacity: 1; }
    53% { opacity: 0; }
    53.8% { opacity: 1; }
    65.5% { opacity: 0; }
    67% { opacity: 1; }
    68.5%, 100% { opacity: 0; }
}
@keyframes tip-ctx-pop {
    0%, 20.5% { opacity: 0; transform: scale(0.92); }
    22%, 31.5% { opacity: 1; transform: scale(1); }
    33.5%, 100% { opacity: 0; transform: scale(0.95); }
}
@keyframes tip-ctx-hover {
    0%, 25.5%, 32.5%, 100% { opacity: 0; }
    26%, 31.5% { opacity: 1; }
}
@keyframes tip-save-pill {
    0%, 68% { opacity: 0.55; }
    69.5%, 96% { opacity: 1; }
    100% { opacity: 0.55; }
}
@keyframes tip-tabs-r-new {
    0%, 8% { opacity: 0; transform: scale(0.35); }
    9.5% { opacity: 0.9; transform: scale(1); }
    13%, 100% { opacity: 0; transform: scale(1.65); }
}
@keyframes tip-tabs-r-rclick {
    0%, 19% { opacity: 0; transform: scale(0.35); }
    20.5% { opacity: 0.9; transform: scale(1); }
    24%, 100% { opacity: 0; transform: scale(1.65); }
}
@keyframes tip-tabs-r-dup {
    0%, 28.5% { opacity: 0; transform: scale(0.35); }
    30% { opacity: 0.9; transform: scale(1); }
    33.5%, 100% { opacity: 0; transform: scale(1.65); }
}
@keyframes tip-tabs-r-dbl1 {
    0%, 39.5% { opacity: 0; transform: scale(0.35); }
    41% { opacity: 0.92; transform: scale(1); }
    45%, 100% { opacity: 0; transform: scale(1.6); }
}
@keyframes tip-tabs-r-dbl2 {
    0%, 41.8% { opacity: 0; transform: scale(0.45); }
    43.3% { opacity: 0.92; transform: scale(1.1); }
    47.5%, 100% { opacity: 0; transform: scale(1.75); }
}
@keyframes tip-tabs-pill-rclick {
    0%, 18.5% { opacity: 0; transform: translateY(3px); }
    20%, 25% { opacity: 1; transform: translateY(0); }
    27.5%, 100% { opacity: 0; transform: translateY(-2px); }
}
@keyframes tip-tabs-pill-dbl {
    0%, 39% { opacity: 0; transform: translateY(3px); }
    40.5%, 46.5% { opacity: 1; transform: translateY(0); }
    49%, 100% { opacity: 0; transform: translateY(-2px); }
}
@keyframes tip-tabs-pill-drag {
    0%, 73.5% { opacity: 0; transform: translateY(10px); }
    75.5% { opacity: 1; transform: translateY(8px); }
    84.5% { opacity: 1; transform: translateY(-20px); }
    87.5%, 100% { opacity: 0; transform: translateY(-24px); }
}

/* Keyframes：场景 2 */
@keyframes tip-sc-key-find {
    0% { opacity: 0; transform: scale(0.92); }
    2% { opacity: 1; transform: scale(1); }
    3.5% { opacity: 1; transform: scale(0.92); }
    5.5%, 8% { opacity: 1; transform: scale(1); }
    11%, 100% { opacity: 0; transform: scale(0.96); }
}
@keyframes tip-sc-key-goto {
    0%, 36% { opacity: 0; transform: scale(0.92); }
    38% { opacity: 1; transform: scale(1); }
    39.5% { opacity: 1; transform: scale(0.92); }
    41.5%, 44% { opacity: 1; transform: scale(1); }
    47%, 100% { opacity: 0; transform: scale(0.96); }
}
@keyframes tip-find-bar {
    0%, 4.5% { opacity: 0; transform: translateY(-4px); }
    7.5%, 33.5% { opacity: 1; transform: translateY(0); }
    36.5%, 100% { opacity: 0; transform: translateY(-4px); }
}
@keyframes tip-find-t1 {
    0% { opacity: 0; }
    9% { opacity: 1; }
    13%, 100% { opacity: 0; }
}
@keyframes tip-find-t2 {
    0% { opacity: 0; }
    13% { opacity: 1; }
    17%, 100% { opacity: 0; }
}
@keyframes tip-find-t3 {
    0% { opacity: 0; }
    17% { opacity: 1; }
    35%, 100% { opacity: 0; }
}
@keyframes tip-find-caret-pos {
    0% { transform: translateX(0); }
    9% { transform: translateX(6px); }
    13% { transform: translateX(12px); }
    17%, 100% { transform: translateX(18px); }
}
@keyframes tip-find-caret-blink {
    0% { opacity: 0; }
    7% { opacity: 1; }
    20% { opacity: 0; }
    22% { opacity: 1; }
    28% { opacity: 0; }
    30% { opacity: 1; }
    34%, 100% { opacity: 0; }
}
@keyframes tip-find-c1 {
    0% { opacity: 0; }
    17% { opacity: 1; }
    23%, 100% { opacity: 0; }
}
@keyframes tip-find-c2 {
    0% { opacity: 0; }
    23% { opacity: 1; }
    35%, 100% { opacity: 0; }
}
@keyframes tip-match-a {
    0%, 16%, 35.5%, 100% { opacity: 0; }
    17%, 34% { opacity: 0.34; }
}
@keyframes tip-match-b {
    0%, 16%, 35.5%, 100% { opacity: 0; }
    17%, 34% { opacity: 0.34; }
}
@keyframes tip-match-a-active {
    0%, 16.5%, 23%, 100% { opacity: 0; }
    17.5%, 22.5% { opacity: 0.62; }
}
@keyframes tip-match-b-active {
    0%, 22.5%, 35%, 100% { opacity: 0; }
    23.5%, 33.5% { opacity: 0.62; }
}
@keyframes tip-goto-bar {
    0%, 40.5% { opacity: 0; transform: translateY(-4px); }
    43%, 63.5% { opacity: 1; transform: translateY(0); }
    66%, 100% { opacity: 0; transform: translateY(-4px); }
}
@keyframes tip-goto-t0 {
    0% { opacity: 0; }
    43% { opacity: 1; }
    48%, 100% { opacity: 0; }
}
@keyframes tip-goto-t1 {
    0% { opacity: 0; }
    48% { opacity: 1; }
    52%, 100% { opacity: 0; }
}
@keyframes tip-goto-t2 {
    0% { opacity: 0; }
    52% { opacity: 1; }
    65%, 100% { opacity: 0; }
}
@keyframes tip-goto-caret-pos {
    0% { transform: translateX(6px); }
    48% { transform: translateX(12px); }
    52%, 100% { transform: translateX(18px); }
}
@keyframes tip-goto-caret-blink {
    0% { opacity: 0; }
    43% { opacity: 1; }
    56% { opacity: 0; }
    58% { opacity: 1; }
    64%, 100% { opacity: 0; }
}
@keyframes tip-line42-bg {
    0%, 54%, 66%, 100% { opacity: 0; }
    55.5%, 64.5% { opacity: 0.68; }
}
@keyframes tip-line42-num {
    0%, 54%, 66%, 100% { opacity: 0; }
    55.5%, 64.5% { opacity: 1; }
}
@keyframes tip-line42-caret {
    0% { opacity: 0; }
    55.5% { opacity: 1; }
    59% { opacity: 0; }
    61% { opacity: 1; }
    64.5%, 100% { opacity: 0; }
}
@keyframes tip-sc-cursor {
    0%, 66.5% { opacity: 0; transform: translate(264px, 126px); }
    69% { opacity: 1; transform: translate(248px, 120px); }
    72.5%, 79.5% { opacity: 1; transform: translate(212px, 108px); }
    83%, 94% { opacity: 1; transform: translate(254px, 124px); }
    97%, 100% { opacity: 0; transform: translate(254px, 124px); }
}
@keyframes tip-sc-press {
    0%, 73.2%, 75.7%, 76.1%, 78.6%, 100% { transform: scale(1) translate(0, 0); }
    74.4% { transform: scale(0.8) translate(0.5px, 1px); }
    77.3% { transform: scale(0.8) translate(0.5px, 1px); }
}
@keyframes tip-copy-ring1 {
    0%, 73.8% { opacity: 0; transform: scale(0.35); }
    75.5% { opacity: 0.92; transform: scale(1); }
    80%, 100% { opacity: 0; transform: scale(1.6); }
}
@keyframes tip-copy-ring2 {
    0%, 76.5% { opacity: 0; transform: scale(0.45); }
    78.2% { opacity: 0.92; transform: scale(1.1); }
    83%, 100% { opacity: 0; transform: scale(1.75); }
}
@keyframes tip-sc-pill-dbl {
    0%, 73.5% { opacity: 0; transform: translateY(3px); }
    75%, 80.5% { opacity: 1; transform: translateY(0); }
    82.5%, 100% { opacity: 0; transform: translateY(-2px); }
}
@keyframes tip-dbl-select {
    0%, 77%, 95.5%, 100% { opacity: 0; }
    78.2%, 94% { opacity: 1; }
}
@keyframes tip-copied-badge {
    0%, 79%, 95.5%, 100% { opacity: 0; transform: translateY(4px); }
    81%, 94% { opacity: 1; transform: translateY(0); }
}

/* Keyframes：场景 3 */
@keyframes tip-ctx-cursor {
    0%, 2% { opacity: 0; transform: translate(86px, 126px); }
    6% { opacity: 1; transform: translate(96px, 114px); }
    11%, 34% { opacity: 1; transform: translate(148px, 88px); }
    42%, 53% { opacity: 1; transform: translate(176px, 76px); }
    60%, 93% { opacity: 1; transform: translate(186px, 128px); }
    97%, 100% { opacity: 0; transform: translate(186px, 128px); }
}
@keyframes tip-ctx-press {
    0%, 12.5%, 15.8%, 16.2%, 19.2%, 26.8%, 30.8%, 46.2%, 50.2%, 100% {
        transform: scale(1) translate(0, 0);
    }
    14.2% { transform: scale(0.8) translate(0.5px, 1px); }
    17.5% { transform: scale(0.8) translate(0.5px, 1px); }
    28.5% { transform: scale(0.82) translate(0.5px, 1px); }
    48% { transform: scale(0.82) translate(0.5px, 1px); }
}
@keyframes tip-ctx-r-dbl1 {
    0%, 13.5% { opacity: 0; transform: scale(0.35); }
    15.5% { opacity: 0.92; transform: scale(1); }
    20%, 100% { opacity: 0; transform: scale(1.6); }
}
@keyframes tip-ctx-r-dbl2 {
    0%, 16.8% { opacity: 0; transform: scale(0.45); }
    18.8% { opacity: 0.92; transform: scale(1.1); }
    23.5%, 100% { opacity: 0; transform: scale(1.75); }
}
@keyframes tip-ctx-r-rclick {
    0%, 27.5% { opacity: 0; transform: scale(0.35); }
    29.5% { opacity: 0.9; transform: scale(1); }
    34%, 100% { opacity: 0; transform: scale(1.65); }
}
@keyframes tip-ctx-r-click {
    0%, 47% { opacity: 0; transform: scale(0.35); }
    49% { opacity: 0.9; transform: scale(1); }
    53.5%, 100% { opacity: 0; transform: scale(1.6); }
}
@keyframes tip-ctx-pill-dbl {
    0%, 13% { opacity: 0; transform: translateY(3px); }
    15%, 21% { opacity: 1; transform: translateY(0); }
    23%, 100% { opacity: 0; transform: translateY(-2px); }
}
@keyframes tip-ctx-pill-rclick {
    0%, 27% { opacity: 0; transform: translateY(3px); }
    29%, 34% { opacity: 1; transform: translateY(0); }
    36.5%, 100% { opacity: 0; transform: translateY(-2px); }
}
@keyframes tip-ctx-select {
    0%, 17.5%, 54%, 100% { opacity: 0; }
    19%, 52% { opacity: 1; }
}
@keyframes tip-menu-card {
    0%, 29.5% { opacity: 0; transform: scale(0.92); }
    33%, 52% { opacity: 1; transform: scale(1); }
    55%, 100% { opacity: 0; transform: scale(0.94); }
}
@keyframes tip-ctx-focus {
    0%, 40%, 55%, 100% { opacity: 0; }
    43%, 52% { opacity: 1; }
}
@keyframes tip-ctx-val-raw {
    0% { opacity: 1; }
    54% { opacity: 0; }
    96.5%, 100% { opacity: 1; }
}
@keyframes tip-ctx-val-dec {
    0% { opacity: 0; }
    54% { opacity: 1; }
    96.5%, 100% { opacity: 0; }
}
@keyframes tip-ctx-sync-arrow {
    0%, 53%, 68%, 100% { opacity: 0; transform: translateX(-2px); }
    56%, 64% { opacity: 1; transform: translateX(0); }
}
@keyframes tip-ctx-preview-hi {
    0%, 54%, 96.5%, 100% { opacity: 0; }
    57%, 94% { opacity: 0.72; }
}
@keyframes tip-ctx-decoded-pill {
    0%, 55%, 96.5%, 100% { opacity: 0; transform: translateY(3px); }
    59%, 94% { opacity: 1; transform: translateY(0); }
}

/* Keyframes：场景 4 */
@keyframes tip-tr-cursor {
    0%, 3% { opacity: 0; transform: translate(276px, 56px); }
    7% { opacity: 1; transform: translate(256px, 40px); }
    11%, 20% { opacity: 1; transform: translate(230px, 23.5px); }
    26%, 90% { opacity: 1; transform: translate(254px, 54px); }
    96%, 100% { opacity: 0; transform: translate(254px, 54px); }
}
@keyframes tip-tr-press {
    0%, 12.5%, 18%, 100% { transform: scale(1) translate(0, 0); }
    15% { transform: scale(0.82) translate(0.5px, 1px); }
}
@keyframes tip-btn-press {
    0%, 12%, 21%, 100% { transform: scale(1); }
    15.5% { transform: scale(0.86); }
}
@keyframes tip-transfer-ring {
    0%, 13.5% { opacity: 0; transform: scale(0.75); }
    18% { opacity: 0.92; transform: scale(1.18); }
    27%, 100% { opacity: 0; transform: scale(1.7); }
}
@keyframes tip-transfer-source {
    0%, 19%, 50%, 100% { opacity: 1; }
    24%, 44% { opacity: 0.45; }
}
@keyframes tip-tr-left-raw {
    0%, 42%, 92%, 100% { opacity: 1; }
    48%, 86% { opacity: 0; }
}
@keyframes tip-tr-left-folded {
    0%, 44%, 92%, 100% { opacity: 0; }
    50%, 86% { opacity: 1; }
}
@keyframes tip-tr-fold-hi {
    0%, 48%, 76%, 100% { opacity: 0; }
    53%, 68% { opacity: 0.9; }
}
@keyframes tip-transfer-fly {
    0%, 18% { opacity: 0; transform: translateX(0); }
    23% { opacity: 1; transform: translateX(0); }
    45% { opacity: 1; transform: translateX(-220px); }
    52%, 100% { opacity: 0; transform: translateX(-220px); }
}

/* Keyframes：场景 5 */
@keyframes tip-lay-cursor {
    0%, 2% { opacity: 0; transform: translate(252px, 94px); }
    5%, 9% { opacity: 1; transform: translate(230px, 78px); }
    19%, 21% { opacity: 1; transform: translate(168px, 78px); }
    34%, 36% { opacity: 1; transform: translate(292px, 78px); }
    45%, 49% { opacity: 1; transform: translate(230px, 78px); }
    55%, 92% { opacity: 1; transform: translate(122px, 23.5px); }
    97%, 100% { opacity: 0; transform: translate(136px, 40px); }
}
@keyframes tip-lay-press {
    0%, 6.5%, 47%, 56%, 59.8%, 63.5%, 78.5%, 82.3%, 86%, 100% { transform: scale(1) translate(0, 0); }
    8.5%, 45.5% { transform: scale(0.84) translate(0.5px, 1px); }
    58% { transform: scale(0.8) translate(0.5px, 1px); }
    61.6% { transform: scale(0.8) translate(0.5px, 1px); }
    80.5% { transform: scale(0.8) translate(0.5px, 1px); }
    84.1% { transform: scale(0.8) translate(0.5px, 1px); }
}
@keyframes tip-layout-slide {
    0%, 9% { transform: translateX(0); }
    19%, 21% { transform: translateX(-62px); }
    34%, 36% { transform: translateX(62px); }
    45%, 64% { transform: translateX(0); }
    70%, 85% { transform: translateX(212px); }
    92%, 100% { transform: translateX(0); }
}
@keyframes tip-lay-b50 {
    0%, 10%, 40%, 64%, 89%, 100% { opacity: 1; }
    12%, 38%, 66%, 87% { opacity: 0; }
}
@keyframes tip-lay-b35 {
    0%, 10%, 28%, 100% { opacity: 0; }
    12%, 25% { opacity: 1; }
}
@keyframes tip-lay-b65 {
    0%, 25%, 40%, 100% { opacity: 0; }
    28%, 38% { opacity: 1; }
}
@keyframes tip-lay-b100 {
    0%, 64%, 89%, 100% { opacity: 0; }
    67%, 87% { opacity: 1; }
}
@keyframes tip-lay-pill-drag {
    0%, 6% { opacity: 0; transform: translate(0, 3px); }
    9% { opacity: 1; transform: translate(0, 0); }
    19%, 21% { opacity: 1; transform: translate(-62px, 0); }
    34%, 36% { opacity: 1; transform: translate(62px, 0); }
    45% { opacity: 1; transform: translate(0, 0); }
    48%, 100% { opacity: 0; transform: translate(0, 2px); }
}
@keyframes tip-header-dbl1 {
    0%, 56.5%, 64.5%, 79%, 87%, 100% { opacity: 0; transform: scale(0.35); }
    59%, 81.5% { opacity: 0.92; transform: scale(1); }
}
@keyframes tip-header-dbl2 {
    0%, 60%, 68%, 82.5%, 90.5%, 100% { opacity: 0; transform: scale(0.45); }
    62.5%, 85% { opacity: 0.92; transform: scale(1.1); }
}
@keyframes tip-lay-pill-header {
    0%, 56%, 66%, 78.5%, 88.5%, 100% { opacity: 0; transform: translateY(3px); }
    58.5%, 64%, 81%, 86.5% { opacity: 1; transform: translateY(0); }
}

@media (prefers-reduced-motion: reduce) {
    .svg-anim-tabs-cursor,
    .svg-anim-tabs-press,
    .svg-anim-tabs-newbtn,
    .svg-anim-tabs-t1,
    .svg-anim-tabs-t1-active,
    .svg-anim-tabs-t1-trash,
    .svg-anim-tabs-t2,
    .svg-anim-tabs-t2-active,
    .svg-anim-tabs-t3,
    .svg-anim-tabs-t3-edit,
    .svg-anim-tabs-t3-drag,
    .svg-anim-tabs-dropline,
    .svg-anim-del-0,
    .svg-anim-del-1,
    .svg-anim-del-2,
    .svg-anim-type-1,
    .svg-anim-type-2,
    .svg-anim-type-3,
    .svg-anim-type-4,
    .svg-anim-caret-pos,
    .svg-anim-caret-blink,
    .svg-anim-ctx-pop,
    .svg-anim-ctx-hover,
    .svg-anim-save-pill,
    .svg-anim-tabs-r-new,
    .svg-anim-tabs-r-rclick,
    .svg-anim-tabs-r-dup,
    .svg-anim-tabs-r-dbl1,
    .svg-anim-tabs-r-dbl2,
    .svg-anim-tabs-pill-rclick,
    .svg-anim-tabs-pill-dbl,
    .svg-anim-tabs-pill-drag,
    .svg-anim-sc-key-find,
    .svg-anim-sc-key-goto,
    .svg-anim-find-bar,
    .svg-anim-find-t1,
    .svg-anim-find-t2,
    .svg-anim-find-t3,
    .svg-anim-find-caret-pos,
    .svg-anim-find-caret-blink,
    .svg-anim-find-c1,
    .svg-anim-find-c2,
    .svg-anim-match-a,
    .svg-anim-match-b,
    .svg-anim-match-a-active,
    .svg-anim-match-b-active,
    .svg-anim-goto-bar,
    .svg-anim-goto-t0,
    .svg-anim-goto-t1,
    .svg-anim-goto-t2,
    .svg-anim-goto-caret-pos,
    .svg-anim-goto-caret-blink,
    .svg-anim-line42-bg,
    .svg-anim-line42-num,
    .svg-anim-line42-caret,
    .svg-anim-copy-ring1,
    .svg-anim-copy-ring2,
    .svg-anim-dbl-select,
    .svg-anim-copied-badge,
    .svg-anim-sc-cursor,
    .svg-anim-sc-press,
    .svg-anim-sc-pill-dbl,
    .svg-anim-ctx-select,
    .svg-anim-menu-card,
    .svg-anim-ctx-focus,
    .svg-anim-ctx-val-raw,
    .svg-anim-ctx-val-dec,
    .svg-anim-ctx-sync-arrow,
    .svg-anim-ctx-preview-hi,
    .svg-anim-ctx-decoded-pill,
    .svg-anim-ctx-cursor,
    .svg-anim-ctx-press,
    .svg-anim-ctx-r-dbl1,
    .svg-anim-ctx-r-dbl2,
    .svg-anim-ctx-r-rclick,
    .svg-anim-ctx-r-click,
    .svg-anim-ctx-pill-dbl,
    .svg-anim-ctx-pill-rclick,
    .svg-anim-transfer-btn,
    .svg-anim-transfer-ring,
    .svg-anim-transfer-source,
    .svg-anim-tr-left-raw,
    .svg-anim-tr-left-folded,
    .svg-anim-tr-fold-hi,
    .svg-anim-transfer-fly,
    .svg-anim-tr-cursor,
    .svg-anim-tr-press,
    .svg-anim-layout-right,
    .svg-anim-lay-b50,
    .svg-anim-lay-b35,
    .svg-anim-lay-b65,
    .svg-anim-lay-b100,
    .svg-anim-header-dbl1,
    .svg-anim-header-dbl2,
    .svg-anim-lay-cursor,
    .svg-anim-lay-press,
    .svg-anim-lay-pill-drag,
    .svg-anim-lay-pill-header {
        animation: none;
    }
    .svg-cursor,
    .svg-ripple,
    .svg-ripple-right,
    .svg-anim-tabs-pill-rclick,
    .svg-anim-tabs-pill-dbl,
    .svg-anim-tabs-pill-drag,
    .svg-anim-tabs-t3-drag,
    .svg-anim-tabs-dropline,
    .svg-anim-sc-pill-dbl,
    .svg-anim-sc-key-find,
    .svg-anim-sc-key-goto,
    .svg-anim-find-t1,
    .svg-anim-find-t2,
    .svg-anim-find-c1,
    .svg-anim-find-caret-blink,
    .svg-anim-match-a-active,
    .svg-anim-match-b-active,
    .svg-anim-ctx-pill-dbl,
    .svg-anim-ctx-pill-rclick,
    .svg-anim-ctx-select,
    .svg-anim-menu-card,
    .svg-anim-ctx-val-raw,
    .svg-anim-ctx-sync-arrow,
    .svg-anim-lay-pill-header,
    .svg-anim-lay-pill-drag,
    .svg-anim-lay-b35,
    .svg-anim-lay-b65,
    .svg-anim-lay-b100,
    .svg-anim-ctx-pop,
    .svg-anim-caret-blink,
    .svg-anim-del-0,
    .svg-anim-del-1,
    .svg-anim-del-2,
    .svg-anim-type-1,
    .svg-anim-type-2,
    .svg-anim-type-3,
    .svg-anim-tabs-t1-active,
    .svg-anim-tabs-t1-trash,
    .svg-anim-tabs-t2-active,
    .svg-anim-tabs-t3-edit,
    .svg-anim-goto-bar,
    .svg-anim-goto-t0,
    .svg-anim-goto-t1,
    .svg-anim-goto-t2,
    .svg-anim-goto-caret-blink,
    .svg-anim-line42-bg,
    .svg-anim-line42-num,
    .svg-anim-line42-caret,
    .svg-anim-copied-badge,
    .svg-anim-dbl-select,
    .svg-anim-tr-left-raw,
    .svg-anim-tr-fold-hi,
    .svg-anim-transfer-fly {
        opacity: 0;
    }
    .svg-anim-tabs-t2,
    .svg-anim-tabs-t3,
    .svg-anim-type-4,
    .svg-anim-save-pill,
    .svg-anim-find-bar,
    .svg-anim-find-t3,
    .svg-anim-find-c2,
    .svg-anim-ctx-val-dec,
    .svg-anim-ctx-preview-hi,
    .svg-anim-ctx-decoded-pill,
    .svg-anim-tr-left-folded,
    .svg-anim-lay-b50 {
        opacity: 1;
    }
}
}
</style>
