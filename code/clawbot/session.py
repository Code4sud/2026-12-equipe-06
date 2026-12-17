"""Mémoire de la conversation avec l'agent : règles annoncées, question en attente de réponse.

Une seule session par serveur : il n'y a qu'un bras et qu'une scène, partagés par tous les clients.
shortcut: une session commune à tous les navigateurs ; la rendre par client si plusieurs opérateurs dialoguent à la fois.
"""
from __future__ import annotations

import copy
import threading


class Session:
    def __init__(self):
        self._lock = threading.Lock()
        self._rules: list[dict] = []  # règles annoncées (« les grands cubes vont sur le plateau rouge »)
        self.pending: dict | None = None  # {"consigne", "question", "goal"?, "missing"?} : question posée, sans réponse
        self.focus: dict | None = None  # last object an instruction designated (conversation context for Bypass All)

    @property
    def rules(self) -> list[dict]:
        with self._lock:
            return copy.deepcopy(self._rules)

    def announce(self, rules: list[dict]) -> list[dict]:
        """Ajoute des règles ; une règle plus récente sur les mêmes cubes remplace l'ancienne."""
        with self._lock:
            for r in rules:
                self._rules = [old for old in self._rules if old["cube"] != r["cube"]]
                self._rules.insert(0, copy.deepcopy(r))  # la plus récente d'abord : elle l'emporte
            return copy.deepcopy(self._rules)

    def forget(self) -> None:
        with self._lock:
            self._rules = []
