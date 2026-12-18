"""Export a neat-python winner genome to portable JSON for the web build.

Usage: .venv/bin/python export_model.py [flapper.dat] [model.json]

The exported network is a plain feed-forward graph. Input nodes keep
neat-python's negative keys (-1, -2, ...) in input order; the web runtime
maps inp[0] -> -1, inp[1] -> -2, and so on.
"""
import json
import os
import pickle
import sys

import neat


def export(genome_path="flapper.dat", config_path="config1.txt", out_path="web/model.json"):
    config = neat.config.Config(
        neat.DefaultGenome,
        neat.DefaultReproduction,
        neat.DefaultSpeciesSet,
        neat.DefaultStagnation,
        config_path,
    )
    with open(genome_path, "rb") as f:
        genome = pickle.load(f)

    # neat-python maps inp[i] to input key -(i+1); input nodes are implicit
    # (not stored in genome.nodes), so derive them from the config.
    input_ids = [-(i + 1) for i in range(config.genome_config.num_inputs)]
    output_ids = list(config.genome_config.output_keys)

    def name_of(value):
        return value if isinstance(value, str) else value.__name__

    nodes = []
    for node_id, node in genome.nodes.items():
        # neat-python 2.x sigmoid squashes 5*z into [-60, 60] before exp;
        # record that so the web runtime reproduces the trained behavior.
        activation = name_of(node.activation)
        nodes.append({
            "id": node_id,
            "bias": node.bias,
            "response": node.response,
            "activation": activation,
            "activationScale": 5.0 if activation == "sigmoid" else 1.0,
            "aggregation": name_of(node.aggregation),
        })

    connections = []
    for (src, dst), conn in genome.connections.items():
        if not conn.enabled:
            continue
        connections.append({"from": src, "to": dst, "weight": conn.weight})

    model = {
        "meta": {
            "source": os.path.basename(genome_path),
            "fitness": genome.fitness,
            "inputs": len(input_ids),
            "outputs": len(output_ids),
            "input_ids": input_ids,
            "output_ids": output_ids,
        },
        "nodes": nodes,
        "connections": connections,
    }

    os.makedirs(os.path.dirname(out_path) or ".", exist_ok=True)
    with open(out_path, "w") as f:
        json.dump(model, f, indent=2)
    print(f"wrote {out_path}: {len(nodes)} nodes, {len(connections)} enabled connections")
    return model


if __name__ == "__main__":
    args = sys.argv[1:]
    genome_path = args[0] if len(args) > 0 else "flapper.dat"
    out_path = args[1] if len(args) > 1 else "web/model.json"
    export(genome_path, "config1.txt", out_path)
