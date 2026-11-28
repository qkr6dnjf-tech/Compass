"""Fit binary classifiers and export numeric splits for the Compass Worker."""
import json
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
import lightgbm as lgb
import xgboost as xgb
from catboost import CatBoostClassifier


def cat_tree(tree, level=0, index=0):
    splits = tree.get("splits") or []
    if level == len(splits):
        return tree["leaf_values"][index]
    split = splits[level]
    assert split["split_type"] == "FloatFeature"
    return [split["float_feature_index"], split["border"],
            cat_tree(tree, level + 1, index),
            cat_tree(tree, level + 1, index + (1 << level))]


def xgb_tree(node):
    if "leaf" in node:
        return node["leaf"]
    children = {child["nodeid"]: child for child in node["children"]}
    return [int(node["split"][1:]), float(np.float32(node["split_condition"])),
            xgb_tree(children[node["yes"]]), xgb_tree(children[node["no"]])]


def lgb_tree(node):
    if "leaf_value" in node:
        return node["leaf_value"]
    assert node["decision_type"] == "<="
    return [node["split_feature"], node["threshold"],
            lgb_tree(node["left_child"]), lgb_tree(node["right_child"])]


def main():
    data = json.load(sys.stdin)
    x = np.array([r["x"] for r in data["rows"]])
    y = np.array([r["y"] for r in data["rows"]])
    weight = min(30, (len(y) - y.sum()) / y.sum())
    weights = np.where(y, weight, 1)
    probes = np.array(data["probes"])
    output = []
    for name in data["algorithms"]:
        bias = 0
        if name == "catboost":
            model = CatBoostClassifier(iterations=60, depth=4, learning_rate=0.05,
                                       random_seed=42, thread_count=1, verbose=False,
                                       allow_writing_files=False)
            model.fit(x, y, sample_weight=weights)
            with TemporaryDirectory() as folder:
                path = Path(folder) / "model.json"
                model.save_model(str(path), format="json")
                dump = json.loads(path.read_text())
            scale, (bias,) = dump["scale_and_bias"]
            assert scale == 1
            trees = [cat_tree(t) for t in dump["oblivious_trees"]]
            scores = model.predict_proba(probes)[:, 1]
        elif name == "xgboost":
            model = xgb.XGBClassifier(n_estimators=60, max_depth=4, learning_rate=0.05,
                                      base_score=0.5, random_state=42, n_jobs=1)
            model.fit(x, y, sample_weight=weights)
            trees = [xgb_tree(json.loads(t)) for t in model.get_booster().get_dump(dump_format="json")]
            scores = model.predict_proba(probes)[:, 1]
        elif name == "lightgbm":
            model = lgb.train(dict(objective="binary", num_leaves=16, max_depth=4,
                                   learning_rate=0.05, verbosity=-1, seed=42, num_threads=1),
                              lgb.Dataset(x, label=y, weight=weights), num_boost_round=60)
            trees = [lgb_tree(t["tree_structure"]) for t in model.dump_model()["tree_info"]]
            scores = model.predict(probes, num_threads=1)
        else:
            raise ValueError(name)
        output.append(dict(model=dict(type=name, bias=bias, trees=trees), scores=scores.tolist()))
    json.dump(output, sys.stdout, allow_nan=False)


if __name__ == "__main__":
    main()
