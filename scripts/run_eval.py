"""Run a project's evals from the terminal, for example after changing chunking or the reranker.

    python -m scripts.run_eval --search-only              # embeddings and reranking only
    python -m scripts.run_eval --search-only --no-rerank  # to see what reranking adds
    python -m scripts.run_eval                            # also answers and grades (uses an LLM)
    python -m scripts.run_eval --limit 10                 # a quick look at the first 10
    python -m scripts.run_eval --prompt-file new.txt      # try a prompt before saving it
"""
import argparse
import json
import sys
import time
from datetime import datetime
from pathlib import Path

from app.config import get_settings
from app.embeddings import get_embedder
from app.evaluation import (
    baseline, cases_for, compare, fingerprint, get_eval_store, points, retrieval_score, run_question, search,
    setup, slug,
)
from app.knowledge import get_knowledge
from app.providers import get_provider
from app.providers.base import RateLimited
from app.rerank import Reranker, get_reranker

REPORTS = Path("eval-results")  # not committed: read these to check the grader by hand


def with_retries(step, sleep=time.sleep):
    for attempt in range(10):
        try:
            return step()
        except RateLimited as error:
            print(f"  limit reached, waiting 30s ({error})", file=sys.stderr)
            sleep(30)
    return step()


def last_report(name: str) -> dict | None:
    # the timestamp must follow the name, so "x" doesn't pick up "x-first10"
    found = sorted(REPORTS.glob(f"{name}-{'[0-9]' * 8}-{'[0-9]' * 6}.json"))
    return json.loads(found[-1].read_text()) if found else None


def write_report(name: str, report: dict) -> Path:
    REPORTS.mkdir(exist_ok=True)
    path = REPORTS / f"{name}-{datetime.now():%Y%m%d-%H%M%S}.json"
    path.write_text(json.dumps(report, indent=2))
    return path


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Run a project's evals.")
    parser.add_argument("--project", default="HR Policies")
    parser.add_argument("--search-only", action="store_true", help="score retrieval without an answering model")
    parser.add_argument("--no-rerank", action="store_true")
    parser.add_argument("--prompt-file", type=Path, help="evaluate this prompt instead of the saved one")
    parser.add_argument("--limit", type=int, help="only the first N cases; the run is not saved as a baseline")
    args = parser.parse_args(argv)

    if args.limit is not None and args.limit < 1:
        parser.error("--limit must be at least 1")
    settings, knowledge = get_settings(), get_knowledge()
    project = next((c for c in knowledge.list_collections() if c["name"] == args.project), None)
    questions = cases_for(knowledge.get_collection(project["id"])) if project else []
    if not project or not questions:
        print(f"No project, or no test questions, for {args.project!r}.")
        return 2
    if knowledge.unready(project["id"]):
        print("Every document must be ready first.")
        return 2
    cases = questions[: args.limit]
    partial = len(cases) < len(questions)
    embedder = get_embedder()
    reranker = Reranker("", "") if args.no_rerank else get_reranker()

    if args.search_only:
        name = f"{slug(args.project)}-search" + (f"-first{len(cases)}" if partial else "")
        previous = last_report(name)
        scores = {}
        for case in cases:
            hits = with_retries(lambda: search(case, project["id"], knowledge, embedder, reranker))
            scores[case["id"]] = retrieval_score(case, hits)
        scored = {key: value for key, value in scores.items() if value is not None}
        print(f"Retrieval: {sum(scored.values())} of {2 * len(scored)} points")
        print("Incomplete:", ", ".join(k for k, v in scored.items() if v < 2) or "none")
        if previous:
            old = previous["scores"]
            print("Worse than last time:", ", ".join(k for k, v in scored.items() if v < (old.get(k) or 0)) or "none")
            print("Better than last time:", ", ".join(k for k, v in scored.items() if v > (old.get(k) or 0)) or "none")
        used = setup("none", "none", reranker)
        print("Report:", write_report(name, {"setup": used, "scores": scores}))
        return 0

    provider_name = settings.default_llm_provider
    model = getattr(settings, f"{provider_name}_model")
    provider = get_provider(provider_name, model)
    prompt = args.prompt_file.read_text().strip() if args.prompt_file else project["system_prompt"]
    evals = get_eval_store()
    made_with = setup(provider_name, model, reranker, counts=not (partial or args.no_rerank))
    if partial:  # not stored: a few cases must never count as a tested prompt
        run = {"id": sys.maxsize, "collection_id": project["id"], "setup": made_with}
    else:
        seen = fingerprint(project["id"], questions, knowledge)
        run = evals.create(project["id"], prompt, questions, seen, made_with)
    results = []
    for position, case in enumerate(cases):
        def answer():
            if not partial:  # so the Evals screen shows it as running, not stopped
                evals.touch(run["id"])
            return run_question(case, project["id"], prompt, knowledge, embedder, reranker, provider)

        result = with_retries(answer)
        results.append(result)
        if not partial:
            evals.add_result(run["id"], position, result)
        print(f"{'ok  ' if result['passed'] else 'FAIL'} {case['id']} {case['question'][:70]}", flush=True)
        print(f"     retrieval {result['retrieval']}, answer {result['score']}. {result['reason']}", flush=True)

    previous = None if args.no_rerank else baseline(run, knowledge, evals)
    outcome = compare(results, previous and previous["results"], is_saved=prompt == project["system_prompt"])
    print(f"\nPassed {sum(r['passed'] for r in results)} of {len(results)}, "
          f"{sum(map(points, results))} of {2 * len(results)} points")
    print(f"Invented facts: {sum(r['invented'] for r in results)} | "
          f"Citation problems: {sum(not r['citations_ok'] for r in results)}")
    print(f"Verdict: {outcome['verdict']}. {outcome['message']}")
    print("Report:", write_report(
        slug(args.project) + (f"-first{len(cases)}" if partial else ""), {"setup": run["setup"], "results": results}
    ))
    return 1 if outcome["verdict"] == "block" else 0


if __name__ == "__main__":
    sys.exit(main())
