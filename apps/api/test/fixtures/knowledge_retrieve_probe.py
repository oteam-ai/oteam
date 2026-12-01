"""Probe worker._retrieve turn-limit handling with stubbed litellm and SDK."""
import json
import sys
import types
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "resources" / "pageindex"))
import worker


def make_call(name, arguments, call_id="c1"):
    return types.SimpleNamespace(
        id=call_id,
        function=types.SimpleNamespace(name=name, arguments=arguments),
    )


def make_response(content=None, tool_calls=None):
    message = types.SimpleNamespace(content=content, tool_calls=tool_calls)
    return types.SimpleNamespace(choices=[types.SimpleNamespace(message=message)], usage=None)


SELECTION = json.dumps(
    {"evidence": [{"pageindex_doc_id": "pi-1", "pages": [1], "reason": "r"}]}
)


class FakeClient:
    def __init__(self, **kwargs):
        pass

    def get_document(self, doc_id):
        return {"pageNum": 2, "metadata": {"oteamDocumentId": "d1"}}

    def get_page_content(self, doc_id, pages):
        return [{"page_index": int(p), "markdown": f"text {p}"} for p in pages.split(",")]


def install_fakes(completion):
    litellm = types.ModuleType("litellm")
    litellm.completion = completion
    pageindex = types.ModuleType("pageindex")
    pageindex.PageIndexClient = FakeClient
    agent_tools = types.ModuleType("pageindex.agent_tools")
    agent_tools.TOOL_CONTRACT = {
        name: {"description": name, "schema": {"type": "object", "properties": {}}}
        for name in worker.READ_TOOLS
    }
    calls = []

    def call_tool(client, name, arguments, doc_ids=None):
        calls.append((name, arguments))
        return "ok", False

    agent_tools.call_tool = call_tool
    sys.modules["litellm"] = litellm
    sys.modules["pageindex"] = pageindex
    sys.modules["pageindex.agent_tools"] = agent_tools
    return calls


def payload(max_turns):
    return {
        "storagePath": "/tmp/unused",
        "docIds": ["pi-1"],
        "question": "q",
        "retrievalModel": "test-model",
        "maxTurns": max_turns,
    }


def loop_scenario():
    choices = []

    def completion(**kwargs):
        choices.append(kwargs["tool_choice"])
        if kwargs["tool_choice"] == "none":
            return make_response(content=SELECTION)
        return make_response(tool_calls=[make_call("browse_documents", "{}")])

    install_fakes(completion)
    result = worker._retrieve(payload(3))
    return {
        "toolChoices": choices,
        "toolRounds": result["toolRounds"],
        "evidence": len(result["evidence"]),
    }


def duplicate_scenario():
    turns = []
    last_messages = []

    def completion(**kwargs):
        turns.append(kwargs["tool_choice"])
        last_messages.clear()
        last_messages.extend(kwargs["messages"])
        if len(turns) >= 3:
            return make_response(content=SELECTION)
        return make_response(tool_calls=[make_call("browse_documents", "{}")])

    calls = install_fakes(completion)
    result = worker._retrieve(payload(4))
    duplicate_messages = [
        m["content"] for m in last_messages
        if m.get("role") == "tool" and "Duplicate" in str(m.get("content"))
    ]
    return {
        "toolRounds": result["toolRounds"],
        "evidence": len(result["evidence"]),
        "realCalls": len(calls),
        "duplicateMessages": len(duplicate_messages),
    }


def truncated_scenario():
    truncated = (
        '{"evidence":[{"pageindex_doc_id":"pi-1","pages":[1],"reason":"a"},'
        '{"pageindex_doc_id":"pi-1","pages":[2],"reason":"b"},'
        '{"pageindex_doc_id":"pi-1","pages":[3],"reason":"c'
    )

    def completion(**kwargs):
        return make_response(content=truncated)

    install_fakes(completion)
    result = worker._retrieve(payload(2))
    return {"evidence": len(result["evidence"]), "pages": [e["pageIndex"] for e in result["evidence"]]}


def prose_scenario():
    choices = []

    def completion(**kwargs):
        choices.append(kwargs["tool_choice"])
        if len(choices) == 1:
            return make_response(content="抱歉，我认为第一页最相关。")
        return make_response(content=SELECTION)

    install_fakes(completion)
    result = worker._retrieve(payload(2))
    return {"toolChoices": choices, "evidence": len(result["evidence"])}


print(json.dumps({
    "loop": loop_scenario(),
    "duplicate": duplicate_scenario(),
    "truncated": truncated_scenario(),
    "prose": prose_scenario(),
}))