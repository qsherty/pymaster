"""PyMaster's shared grader. Call _pymaster_execute with request JSON and read result JSON.

Browser execution is in a dedicated WASM worker with a virtual filesystem.
The import and builtin restrictions assume trusted study code. The Node
validator is for authored content.
"""

import ast
import builtins
import contextlib
import io
import json
import math
import pydoc
import sys
import traceback
import types


_OUTPUT_LIMIT = 20_000
_VALUE_LIMIT = 100
_MISSING = object()
_MODULES = frozenset(("math", "statistics", "numpy", "numpy.linalg", "numpy.random", "sys"))
_NUMPY_FILE_APIS = frozenset((
    "ctypeslib", "DataSource", "f2py", "fromfile", "genfromtxt", "lib", "load",
    "loadtxt", "memmap", "save", "savetxt", "savez", "savez_compressed", "testing",
))


class _OutputLimit(BaseException):
    """The aggregate output budget for all cases in a request was exhausted."""


class _Output(io.StringIO):
    encoding = "utf-8"

    def __init__(self, budget):
        super().__init__()
        self.budget = budget

    def write(self, message):
        available = max(self.budget[0], 0)
        if len(message) > available:
            super().write(message[:available])
            self.budget[0] = -1
            raise _OutputLimit
        self.budget[0] = min(self.budget[0], available - len(message))
        return super().write(message)


def _learner_io(lines, stdout, stderr):
    stdin = io.StringIO("".join(line + "\n" for line in lines))
    modules = {}

    def learner_input(prompt=""):
        print(str(prompt), end="")
        line = stdin.readline()
        if not line:
            raise EOFError("Вхідні рядки закінчилися.")
        return line.removesuffix("\n")

    def study_module(name):
        if name in modules:
            return modules[name]
        if name == "sys":
            module = types.ModuleType("sys", "Відомості про Python та потоки введення і виведення.")
            module.stdin, module.stdout, module.stderr = stdin, stdout, stderr
            module.version, module.version_info = sys.version, sys.version_info
            modules[name] = module
            return module

        original = builtins.__import__(name, fromlist=("__name__",))
        module = types.ModuleType(name, original.__doc__)
        modules[name] = module
        parent, _, child = name.rpartition(".")
        if parent:
            setattr(study_module(parent), child, module)
        for key, value in vars(original).items():
            if key.startswith("_") or key in _NUMPY_FILE_APIS:
                continue
            if isinstance(value, types.ModuleType):
                if value.__name__ not in _MODULES:
                    continue
                value = study_module(value.__name__)
            setattr(module, key, value)
        return module

    def learner_import(name, globals=None, locals=None, fromlist=(), level=0):
        if level or name not in _MODULES:
            raise ImportError(f"Модуль «{name}» недоступний у навчальному середовищі.")
        module = study_module(name)
        if fromlist:
            for child in fromlist:
                dotted = f"{name}.{child}"
                if dotted in _MODULES:
                    study_module(dotted)
            return module
        return study_module(name.partition(".")[0])

    safe = {
        name: getattr(builtins, name)
        for name in dir(builtins)
        if not name.startswith("_") and name not in {
            "breakpoint", "compile", "copyright", "credits", "eval", "exec", "exit",
            "globals", "help", "license", "locals", "open", "quit", "vars",
        }
    }
    safe.update({"__import__": learner_import, "input": learner_input})
    namespace = {"__name__": "__main__", "__builtins__": safe}

    def learner_help(target=None):
        if target is None:
            print("Передайте у help(...) функцію, тип або навчальний модуль.")
            return
        if isinstance(target, str):
            label = target
            first, *attributes = target.split(".")
            target = namespace.get(first, safe.get(first, _MISSING))
            if target is _MISSING and first in _MODULES:
                target = study_module(first)
            for attribute in attributes:
                if target is _MISSING or attribute.startswith("_"):
                    target = _MISSING
                    break
                target = getattr(target, attribute, _MISSING)
            if target is _MISSING:
                print(f"Довідку для «{label}» не знайдено в цьому середовищі.")
                return
        print(pydoc.render_doc(target, renderer=pydoc.plaintext))

    safe["help"] = learner_help
    return namespace


def _numpy():
    return sys.modules.get("numpy")


def _decode(value):
    if isinstance(value, list):
        return [_decode(item) for item in value]
    if not isinstance(value, dict):
        return value
    if len(value) == 1:
        if "$tuple" in value:
            return tuple(map(_decode, value["$tuple"]))
        if "$set" in value:
            return set(map(_decode, value["$set"]))
        if "$ndarray" in value:
            return builtins.__import__("numpy").array(_decode(value["$ndarray"]))
    return {key: _decode(item) for key, item in value.items()}


def _coerce_numpy_scalar(value):
    numpy = _numpy()
    if numpy is not None and isinstance(value, numpy.generic):
        return value.item()
    return value


def _equal(actual, expected, tolerance):
    actual = _coerce_numpy_scalar(actual)
    if actual is _MISSING:
        return False
    if isinstance(expected, bool):
        return type(actual) is bool and actual == expected
    if type(expected) in (int, float):
        if type(actual) not in (int, float):
            return False
        if actual == expected or tolerance is None:
            return actual == expected
        try:
            return math.isclose(actual, expected, rel_tol=0, abs_tol=tolerance)
        except OverflowError:
            return False
    if isinstance(expected, list):
        return (
            isinstance(actual, list)
            and len(actual) == len(expected)
            and all(_equal(a, b, tolerance) for a, b in zip(actual, expected))
        )
    if isinstance(expected, dict):
        if len(expected) == 1:
            if "$tuple" in expected:
                return isinstance(actual, tuple) and _equal(list(actual), expected["$tuple"], tolerance)
            if "$set" in expected:
                return isinstance(actual, set) and actual == _decode(expected)
            if "$ndarray" in expected:
                numpy = _numpy()
                return (
                    numpy is not None
                    and isinstance(actual, numpy.ndarray)
                    and actual.size <= _VALUE_LIMIT**2
                    and _equal(actual.tolist(), expected["$ndarray"], tolerance)
                )
        return (
            isinstance(actual, dict)
            and actual.keys() == expected.keys()
            and all(_equal(actual[key], item, tolerance) for key, item in expected.items())
        )
    return type(actual) is type(expected) and actual == expected


def _display(value, depth=0, budget=None):
    if budget is None:
        budget = [_VALUE_LIMIT]
    budget[0] -= 1
    value = _coerce_numpy_scalar(value)
    if value is _MISSING:
        return "(значення відсутнє)"
    if value is None or type(value) is bool:
        return value
    if isinstance(value, str):
        return value[:2000] + ("…" if len(value) > 2000 else "")
    if type(value) is int:
        return value if value.bit_length() <= 53 else f"Ціле число ({value.bit_length()} біт)"
    if type(value) is float:
        return value if math.isfinite(value) else repr(value)
    if depth >= 4:
        return "…"
    if isinstance(value, (list, tuple, set)):
        if len(value) > _VALUE_LIMIT:
            return f"{type(value).__name__} ({len(value)} елементів)"
        items = []
        for item in value:
            if budget[0] <= 0:
                items.append("…")
                break
            items.append(_display(item, depth + 1, budget))
        return items if isinstance(value, list) else {"$" + type(value).__name__: items}
    if isinstance(value, dict):
        if len(value) > _VALUE_LIMIT:
            return f"dict ({len(value)} записів)"
        entries = {}
        for key, item in value.items():
            if budget[0] <= 0:
                entries["…"] = "…"
                break
            displayed_key = key[:100] if isinstance(key, str) else f"({type(key).__name__})"
            entries[displayed_key] = _display(item, depth + 1, budget)
        return entries
    numpy = _numpy()
    if numpy is not None and isinstance(value, numpy.ndarray):
        if value.size > _VALUE_LIMIT:
            return f"ndarray {value.shape}"
        return {"$ndarray": _display(value.tolist(), depth + 1, budget)}
    return f"({type(value).__name__})"


def _streams(lines, budget):
    stdout, stderr = _Output(budget), _Output(budget)
    return stdout, stderr, _learner_io(lines, stdout, stderr)


_LEARNER_FILE = "<PyMaster>"


def _error(exception, source="", offset=0):
    result = {"type": type(exception).__name__, "message": str(exception)[:2000]}
    lines = source.splitlines()
    trace = traceback.TracebackException.from_exception(exception, lookup_lines=False, compact=True)

    def learner_frames(issue):
        frames = []
        for frame in issue.stack:
            if frame.filename != _LEARNER_FILE:
                continue
            line = frame.lineno
            text = lines[line - 1] if line and line <= len(lines) else None
            frames.append(traceback.FrameSummary(frame.filename, line, frame.name, line=text,
                end_lineno=frame.end_lineno, colno=frame.colno, end_colno=frame.end_colno, lookup_line=False))
        issue.stack = traceback.StackSummary.from_list(frames)
        for nested in (issue.__cause__, issue.__context__, *(issue.exceptions or ())):
            if nested is not None:
                learner_frames(nested)

    learner_frames(trace)
    result["trace"] = "".join(trace.format())[:6000]
    if isinstance(exception, SyntaxError):
        result["syntax"] = True
        location = exception.lineno if exception.filename == _LEARNER_FILE else None
    else:
        location = trace.stack[-1].lineno if trace.stack else None
    if location is not None and offset < location <= len(lines):
        result["line"] = location - offset
    return result


def _result(status, stdout="", stderr="", **fields):
    return {"status": status, "stdout": stdout, "stderr": stderr, **fields}


def _run(request, budget):
    stdout, stderr, scope = _streams(request.get("stdin", ()), budget)
    status, fields = "ok", {}
    with contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr):
        try:
            exec(compile(request["code"], _LEARNER_FILE, "exec"), scope)
        except _OutputLimit:
            status = "limit"
        except BaseException as exception:
            status, fields = "error", {"error": _error(exception, request["code"], request.get("learnerLineOffset", 0))}
    if budget[0] < 0:
        status, fields = "limit", {}
    return _result(status, stdout.getvalue(), stderr.getvalue(), **fields)


def _normalized_output(text, strict):
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    return text if strict else text.removesuffix("\n")


def _mismatch(name, expected, actual, detail):
    return {"name": name, "ok": False, "expected": expected, "actual": actual, "detail": detail}


def _grade_case(request, grade, case, scope, stdout):
    name = case["name"]
    if case.get("setup"):
        try:
            exec(compile(case["setup"], "<PyMaster: контекст>", "exec"), scope)
        except _OutputLimit:
            raise
        except BaseException as exception:
            message = _error(exception)
            return _mismatch(name, "Готовий контекст", message["type"], f"Помилка підготовки тесту. {message['message']}")

    stdout_start = stdout.tell()
    expected_error = case.get("error")
    value, args, kwargs = _MISSING, [], {}
    try:
        expression = grade["kind"] == "expression"
        submitted = request["code"]
        code = submitted.strip() if expression else submitted
        offset = -(submitted[:len(submitted) - len(submitted.lstrip())].count("\n")) if expression else 0
        mode = "eval" if expression else "exec"
        tree = ast.parse(code, filename=_LEARNER_FILE, mode=mode)
        if grade.get("syntax"):
            seen = {type(node).__name__ for node in ast.walk(tree)}
            if missing := [item for item in grade["syntax"] if item not in seen]:
                return _mismatch(name, missing, sorted(seen), "Бракує конструкції, яку перевіряє завдання.")
        compiled = compile(tree, _LEARNER_FILE, mode)
        if expression:
            value = eval(compiled, scope)
        else:
            exec(compiled, scope)
            if grade["kind"] == "function":
                entry = case.get("entry", grade.get("entry"))
                function = scope.get(entry)
                if not callable(function):
                    return _mismatch(name, entry, _display(function), "Функція з указаною назвою відсутня.")
                args = _decode(case.get("args", []))
                kwargs = _decode(case.get("kwargs", {}))
                value = function(*args, **kwargs)
    except _OutputLimit:
        raise
    except BaseException as exception:
        failure = _error(exception, code, offset)
        if failure["type"] != expected_error:
            return {**_mismatch(name, expected_error, failure["type"], failure["message"]), "error": failure}
    else:
        if expected_error:
            return _mismatch(name, expected_error, None, "Очікуваний виняток не виник.")

    tolerance = grade.get("tolerance")
    if "expected" in case and not _equal(value, case["expected"], tolerance):
        return _mismatch(name, case["expected"], _display(value), "Результат виразу або повернене значення відрізняється.")
    if "stdout" in case:
        actual = stdout.getvalue()[stdout_start:]
        strict = grade.get("strictOutput", False)
        if _normalized_output(actual, strict) != _normalized_output(case["stdout"], strict):
            return _mismatch(name, case["stdout"], actual, "Текст у виведенні відрізняється.")
    for key, expected in case.get("state", {}).items():
        actual = {"$args": args, "$kwargs": kwargs}.get(key, scope.get(key, _MISSING))
        if not _equal(actual, expected, tolerance):
            return _mismatch(name, expected, _display(actual), f"Кінцеве значення «{key}» відрізняється.")
    return {"name": name, "ok": True}


def _check(request, budget):
    grade = request["grade"]
    results, output, errors = [], [], []
    for case in grade["cases"]:
        stdout, stderr, scope = _streams(case.get("stdin", request.get("stdin", ())), budget)
        try:
            with contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr):
                result = _grade_case(request, grade, case, scope, stdout)
        except _OutputLimit:
            pass
        output.append(stdout.getvalue())
        errors.append(stderr.getvalue())
        if budget[0] < 0:
            return _result("limit", "".join(output), "".join(errors), cases=results)
        results.append(result)
    return _result("ok", "".join(output), "".join(errors), cases=results)


def _pymaster_execute(payload_json: str) -> str:
    request = json.loads(payload_json)
    budget = [_OUTPUT_LIMIT]
    result = _check(request, budget) if "grade" in request else _run(request, budget)
    return json.dumps(result, ensure_ascii=True, allow_nan=False)
