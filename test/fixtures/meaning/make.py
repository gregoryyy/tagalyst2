"""Makes model.onnx and tokenizer.json: a language model of a few words, for the tests.

Words in one row of GROUPS mean the same; all others mean nothing. Needs `pip install onnx`.
"""
import json
import pathlib

import numpy as np
from onnx import TensorProto, checker, helper, numpy_helper, save

GROUPS = [['needle', 'pin', 'nadel'], ['boat', 'ship'], ['river', 'stream']]
here = pathlib.Path(__file__).parent

vocab = {'<s>': 0, '<pad>': 1, '</s>': 2, '<unk>': 3}
table = np.zeros((4 + sum(map(len, GROUPS)), 8), dtype=np.float32)
for n, group in enumerate(GROUPS):
    for word in group:
        table[len(vocab), n] = 1
        vocab[word] = len(vocab)

ints = lambda name: helper.make_tensor_value_info(name, TensorProto.INT64, ['texts', 'tokens'])
graph = helper.make_graph(
    [helper.make_node('Gather', ['table', 'input_ids'], ['words']), helper.make_node('ReduceSum', ['words', 'axis'], ['sentence_embedding'], keepdims=0)], 'words',
    [ints('input_ids'), ints('attention_mask')],
    [helper.make_tensor_value_info('sentence_embedding', TensorProto.FLOAT, ['texts', 8])],
    [numpy_helper.from_array(table, 'table'), numpy_helper.from_array(np.array([1]), 'axis')],
)
model = helper.make_model(graph, opset_imports=[helper.make_opsetid('', 13)], ir_version=8)
checker.check_model(model)
save(model, here / 'model.onnx')
(here / 'tokenizer.json').write_text(json.dumps({
    'version': '1.0', 'truncation': None, 'padding': None, 'added_tokens': [],
    'normalizer': {'type': 'Lowercase'}, 'pre_tokenizer': {'type': 'Whitespace'},
    'post_processor': {'type': 'TemplateProcessing',
                       'single': [{'SpecialToken': {'id': '<s>', 'type_id': 0}}, {'Sequence': {'id': 'A', 'type_id': 0}}, {'SpecialToken': {'id': '</s>', 'type_id': 0}}],
                       'pair': [], 'special_tokens': {token: {'id': token, 'ids': [vocab[token]], 'tokens': [token]} for token in ('<s>', '</s>')}},
    'decoder': None, 'model': {'type': 'WordLevel', 'vocab': vocab, 'unk_token': '<unk>'},
}, indent=1) + '\n')
