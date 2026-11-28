export const treeNames = {catboost: 'CatBoost', xgboost: 'XGBoost', lightgbm: 'LightGBM'};

// A leaf is its raw margin. A branch is [feature, threshold, left, right].
export function validEnsemble(model, dimensions) {
  function validNode(node, depth) {
    if (Number.isFinite(node)) return true;
    return depth < 10 && Array.isArray(node) && node.length === 4 &&
      Number.isInteger(node[0]) && node[0] >= 0 && node[0] < dimensions &&
      Number.isFinite(node[1]) && validNode(node[2], depth + 1) && validNode(node[3], depth + 1);
  }
  return Object.hasOwn(treeNames, model.type) && Number.isFinite(model.bias) &&
    Array.isArray(model.trees) && model.trees.length > 0 && model.trees.length <= 500 &&
    model.trees.every(tree => validNode(tree, 0));
}

export function treeProbability(model, features) {
  let margin = model.bias;
  for (let node of model.trees) {
    while (Array.isArray(node)) {
      const [feature, split, left, right] = node;
      const value = features[feature];
      const goLeft = model.type === 'lightgbm' ? value <= split :
        model.type === 'xgboost' ? Math.fround(value) < split : Math.fround(value) <= split;
      node = goLeft ? left : right;
    }
    margin += node;
  }
  return 1 / (1 + Math.exp(-margin));
}
