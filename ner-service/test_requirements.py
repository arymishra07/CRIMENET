import pathlib
import re
from importlib.metadata import requires, version

from packaging.requirements import Requirement


def test_packages_the_models_need_at_load_time_are_listed():
    """GLiNER's tokenizer is converted from spm.model at load time, which needs protobuf.
    Without it the model fails to load and only the regex rules produce entities."""
    text = pathlib.Path(__file__).with_name("requirements.txt").read_text()
    names = {re.split(r"[<>=\[ ]", line.strip())[0] for line in text.splitlines() if line.strip()}
    assert {"protobuf", "sentencepiece"} <= names


def test_only_the_known_limit_of_gliner_is_passed_over():
    """gliner is installed without its dependencies, because it asks for transformers below 5.23.0."""
    wanted = [Requirement(line) for line in requires("gliner")]
    passed_over = [one.name for one in wanted if not one.marker and version(one.name) not in one.specifier]
    assert passed_over == ["transformers"]
