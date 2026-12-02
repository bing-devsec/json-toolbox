// Paths follow JSON keys. null traverses a slice/map element, false dereferences a pointer.
// Assertions describe the public Go type obtained through reflection, independent of type names.
const at = (expected, ...path) => [path, expected];
const goal = (label, ...checks) => ({ label, checks });
const integer = 'int|int64|uint64';
const decimal = 'float64|json.Number';
const untyped = 'any|json.RawMessage';
const record = 'struct';
const object = 'struct|map';
const rubric = new Map();
function define(ids, ...goals) {
    for (const id of ids.split(' ')) {
        if (rubric.has(id)) throw new Error(`Duplicate Go quality rubric for case ${id}`);
        rubric.set(id, goals);
    }
}

define('01',
    goal('基本字段保留具体类型', at(record), at(integer, 'id'), at('string', 'name'), at('bool', 'enabled'), at(decimal, 'price')),
    goal('嵌套记录保留可访问的字段', at(record, 'profile'), at(integer, 'profile', 'age'), at('string', 'profile', 'city')));
define('02', ...[['user_id', 'UserID'], ['apiURL', 'APIURL'], ['HTTP_status', 'HTTPStatus'], ['uuid', 'UUID']]
    .map(([key, fieldName]) => goal(`Go 字段名保留 ${fieldName} 的缩写`, at({ fieldName }, key))));
define('03 62', goal('树的子列表复用节点类型', at(record), at('slice', 'children'), at({ sameAs: [] }, 'children', null)));
define('04', goal('同一字段同时接收整数与小数', at('slice'), at(record, null), at(decimal, null, 'value')));
define('05', goal('缺失字段仍保留已知的字符串和布尔值类型', at(record, null),
    at('string', null, 'name', false), at('bool', null, 'enabled', false)));
define('06', goal('只对异构元素使用通用类型', at(integer, 'id'), at('slice', 'values'), at(untyped, 'values', null)));
define('07', goal('整数列表元素可空', at('slice', 'values'), at('pointer', 'values', null), at(integer, 'values', null, false)));
define('08', goal('明确 nullable 的字符串和布尔字段保留原始标量类型', at('string', null, 'name', false), at('bool', null, 'enabled', false)));
define('09', goal('空对象保留对象容器', at(object)));
define('10', goal('嵌套空对象保留对象容器及已知兄弟字段', at(object, 'config'), at(integer, 'id')));
define('11', goal('空对象列表保留元素的对象语义', at('slice', 'entries'), at(object, 'entries', null)));
define('12', goal('嵌套空数组保留切片及开放的元素类型', at('slice', 'values'), at(untyped, 'values', null)));
define('13', goal('不同样本贡献到同一个二维数值类型', at('slice', 'matrix'), at('slice', 'matrix', null), at(decimal, 'matrix', null, null)));
define('14 15', goal('索引型键使用字典', at('map')), goal('字典值保留对象字段', at(record, null), at(integer, null, 'id'), at('string', null, 'name')));
define('16', goal('语言代码映射到字符串', at('map'), at('string', null)));
define('17', goal('固定数值属性仍可逐字段访问', at(record), ...['id', 'age', 'count', 'total'].map(key => at(integer, key))));
define('18', goal('拼写冲突的三个 JSON 键各自映射到整数字段', at(record), ...['user_id', 'user-id', 'userID'].map(key => at(integer, key))));
define('19', goal('中文键各自保留可直接访问的标量类型', at(record), at('string', '姓名'), at(integer, '年龄'), at('bool', '启用')));
define('20', goal('数字开头的键仍可作为结构体字段使用', at(record), at('string', '123abc'), at(integer, 'id')));
define('21 22 23 24 43 44 45 46', goal('特殊键的记录保留对象语义，键和值均由 Go 往返校验', at(object)));
define('25', goal('同名根与子字段保留各自的成员', at(integer, 'id'), at(integer, 'root', 'id'), at('string', 'root', 'name')));
define('26', goal('链表可循同一节点类型继续遍历', at(record, 'node'), at({ sameAs: ['node'] }, 'node', 'node')));
define('27 61', goal('账单地址使用数字邮编', at(integer, 'billing', 'address', 'zip')), goal('收件地址使用字符串邮编', at('string', 'shipping', 'address', 'zip')));
define('28 63', goal('合并异形记录时两组的可选字段均保有具体类型', at(record, null),
    at(integer, null, 'a', false), at(integer, null, 'id', false), at('string', null, 'name', false)));
define('29', goal('有符号 64 位边界保留精确数值类型', at('int64|uint64|json.Number', 'id')));
define('30', goal('无符号 64 位边界保留精确数值类型', at('uint64|json.Number', 'id')));
define('31 32 33', goal('带小数点或指数的 JSON 数使用可解码的数值类型', at(decimal, 'value')));
define('34 65', goal('超出双精度表达能力的字段保留精确数字', at('json.Number', 'value')));
define('35 59', goal('JSON 外观的用户字符串保留字符串类型', at('string', 'payload')));
define('36', goal('兼容语法归一化后推断嵌套字段', at('string', 'name'), at('bool', 'enabled'), at('slice', 'tags'), at('string', 'tags', null)));
define('37', goal('空首元素之后的记录仍贡献字段类型', at(record, null), at(integer, null, 'id', false), at('string', null, 'name', false)));
define('38', goal('两个平级分支均有可访问的记录字段', ...['source', 'target'].flatMap(key => [at(integer, key, 'id'), at('string', key, 'name')])));
define('39', goal('根值保留字符串类型', at('string')));
define('40', goal('空根数组保留切片及开放的元素类型', at('slice'), at(untyped, null)));
define('41', goal('子节点复用递归结构', at(record), at({ sameAs: [] }, 'children', null)),
    goal('只在部分子节点出现的字段可选', at('string', 'children', null, 'extra', false)));
define('42', goal('重复记录共享具体记录类型', at('slice'), at(record, null), at(integer, null, 'id'), at('bool', null, 'enabled'), at(decimal, null, 'value')));
define('47', goal('类型化记录为显式 null 和缺失保留不同表示', at(record, null), at(integer, null, 'id'),
    at('json.RawMessage|pointer|struct', null, 'value')));
define('48', goal('可选标量保留数字零和 false', at(record, null), at(integer, null, 'value', false), at('bool', null, 'enabled', false)),
    goal('可选容器保留空数组和空对象', at('slice', null, 'values', false), at(object, null, 'config', false)));
define('49', goal('可空记录元素可继续访问可选 ID', at('slice', 'entries'), at('pointer', 'entries', null),
    at(record, 'entries', null, false), at(integer, 'entries', null, 'id', false)));
define('50', goal('多维切片同时保留数字元素及内层空值', at('slice', 'values'), at('slice', 'values', null), at(integer, 'values', null, null)));
define('51', goal('动态字典的可空值仍是精确数字', at('map'), at('pointer', null), at('int64|uint64|json.Number', null, false)));
define('52', goal('混合列表推迟对高精度元素的解码', at('slice', 'values'), at('json.RawMessage', 'values', null)));
define('53', goal('特殊键对象可容纳文本和精确数字', at(object)));
define('54', goal('同一整数字段覆盖负数和无符号 64 位上界', at('json.Number', null, 'id')));
define('55', goal('混合大整数和小数的字段保留数字精度', at('json.Number', null, 'value')));
define('56 57', goal('高精度根数字保留数字类型', at('json.Number')));
define('58', goal('类似占位符的原始键和内容仍是独立的字符串字段', at('string', '__HPN_START_7f3a9c__123__HPN_END_7f3a9c__'), at('string', 'payload')));
define('60', goal('自然名称 UserID2 仍分配给原键', at({ fieldName: 'UserID2' }, 'userID2')),
    goal('自然名称 Field2 仍分配给原键', at({ fieldName: 'Field2' }, 'Field2')));
define('64', goal('兼容解析的非有限数不妨碍有效整数字段推断', at(integer, 'id'), at('slice', 'values')));
define('66', goal('动态键映射到含 ID 的记录', at('map'), at(record, null), at(integer, null, 'id')),
    goal('字典值合并不同条目贡献的可选字段', at('string', null, 'name', false), at('bool', null, 'enabled', false)));
define('67', goal('动态键再次出现时可复用字典', at('map', 'entries'), at(untyped, 'entries', null), at(object, 'config')));
define('68', goal('极小数和指数使用可解码的具体数字类型', at('json.Number', 'small'), at(decimal, 'exponent')));
define('69', goal('特殊 Unicode 键与整数字段 id 可往返，id 保有整数类型', at(object), at(integer, { fieldOrMapValue: 'id' })));
define('70', goal('标准库识别的多语种文字保留结构体字段', at(record), at('string', '姓名'), at('string', 'город'), at('bool', 'العربية'), at(integer, 'رقم١')));

// Each probe reuses the type inferred from the original sample, changing one branch only.
function branchGoal(label, key, modify, ...checks) {
    return { label, checks, variant: input => ({ ...input, [key]: modify(input[key]) }) };
}
define('71',
    branchGoal('更多层的评论回复', 'thread', node => ({ ...node, replies: [node] }),
        at(record, 'thread'), at({ sameAs: ['thread'] }, 'thread', 'replies', null), at(integer, 'thread', 'id')),
    branchGoal('交换表达式左右分支', 'expression', node => ({ ...node, left: node.right, right: node.left }),
        at(record, 'expression'), at('string', 'expression', 'kind'), at('string', 'expression', 'left', 'kind'), at('string', 'expression', 'right', 'kind')),
    branchGoal('在链表前增加节点', 'chain', node => ({ data: 'before', next: node }),
        at(record, 'chain'), at({ sameAs: ['chain'] }, 'chain', 'next'), at('string', 'chain', 'data')),
    branchGoal('增加目录层级', 'directory', dir => ({ name: 'parent', files: ['parent.txt'], dirs: [dir] }),
        at(record, 'directory'), at({ sameAs: ['directory'] }, 'directory', 'dirs', null), at('string', 'directory', 'files', null)),
    branchGoal('再重复一轮 ping/pong', 'ping', ping => ({ name: 'outer', pong: { name: 'outer-pong', ping } }),
        at(record, 'ping'), at('string', 'ping', 'pong', 'name'), at({ sameAs: ['ping'] }, 'ping', 'pong', 'ping')),
    branchGoal('同一棵树新增字典键 c', 'tree_map', tree => ({ ...tree, sub: { ...tree.sub, c: { name: 'c', sub: {} } } }),
        at(record, 'tree_map'), at('map', 'tree_map', 'sub'), at({ sameAs: ['tree_map'] }, 'tree_map', 'sub', null)),
);

define('72',
    goal('含空字符串键的根记录保留对象语义', at(object)),
    goal('已知数值作为具体字段访问', at('int64|uint64|json.Number', 'big'), at(decimal, 'sci'), at(integer, 'opt', 'always')),
    goal('文本和图片记录共享类型字段，并保留各自可选字段', at('slice', 'items'), at('string', 'items', null, 'type'),
        at('string', 'items', null, 'content', false), at('string', 'items', null, 'url', false),
        at(integer, 'items', null, 'width', false), at(integer, 'items', null, 'height', false)),
    goal('不同位置的 meta 保留各自成员及类型', at('string', 'meta', 'shared'), at(decimal, 'nested', 'meta', 'shared'),
        at('string', 'nested', 'deep', 'meta', 'z'), at('bool', 'items', null, 'meta', 'b', false),
        at(integer, 'items', null, 'meta', 'c', false, null)),
    goal('记录数组允许 null 元素，非空元素可访问 k 和可选 extra', at('slice', 'arr_with_null'),
        at('pointer', 'arr_with_null', null), at(integer, 'arr_with_null', null, 'k'),
        at('string', 'arr_with_null', null, 'extra', false)));

define('73',
    goal('含 emoji 的根对象保留所有键值并通过原样往返', at(object)),
    goal('Go 关键字对应的标量、数组和嵌套成员有具体类型', at(integer, 'type'), at('string', 'func'),
        at('slice', 'range'), at(integer, 'range', null), at('string', 'interface', 'var'), at('bool', 'interface', 'const')),
    goal('大小写不同的 ID、数字键和日文键可独立访问', at(integer, 'ID'), at(integer, 'id'),
        at('string', '123'), at('string', '名前')),
    goal('同名 config 在各自路径上反映观测值', at(untyped, 'config'), at(record, 'state', 'config'),
        at(integer, 'state', 'config', 'a'), at(untyped, 'state', 'config', 'b')),
    goal('全空列表和二维混合列表保留层次，开放元素类型', at('slice', 'all_null'), at(untyped, 'all_null', null),
        at('slice', 'hetero'), at('slice', 'hetero', null), at(untyped, 'hetero', null, null)),
    goal('整数、小数、负零、负指数和大负整数具有合适的数值类型', at(integer, 'num'), at(decimal, 'num2'),
        at(integer, 'neg'), at(decimal, 'negzero'), at(decimal, 'sci_neg'), at('int64|json.Number', 'big_neg')));

export function goQualityGoals(id) {
    const goals = rubric.get(id);
    if (!goals?.length) throw new Error(`Missing Go quality rubric for case ${id}`);
    return goals;
}
