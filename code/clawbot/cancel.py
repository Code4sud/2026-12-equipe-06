"""Annulation d'une exécution de ClawBot : un jeton partagé entre le serveur et le fil qui exécute la mission.

La mission tourne dans un fil Python bloquant (requêtes HTTP vers la sandbox, attentes) : on ne peut pas la tuer de
l'extérieur. L'annulation est donc coopérative, mais vérifiée à chaque endroit où l'agent agit sur le monde :

- avant et après chaque requête vers la sandbox ou Oreus (`RobotAPI._call`) : aucune nouvelle commande ne part après
  l'arrêt, et une réponse arrivée après l'arrêt n'est jamais exploitée ;
- dans chaque attente (`CancelToken.sleep`) : une attente de stabilisation ou de reprise réseau s'interrompt aussitôt ;
- au début de chaque étape du plan d'action (`Context.step`) : aucune étape suivante ne démarre.

`Cancelled` dérive de BaseException, comme KeyboardInterrupt : les `except Exception` de l'agent (une saisie ratée
qui fait passer au cube suivant, un agent Oreus inutilisable…) ne peuvent pas l'avaler et continuer la mission.

Au moment de l'arrêt, les fonctions enregistrées par `on_cancel` sont appelées une fois, depuis le fil qui demande
l'arrêt : c'est là que le contexte envoie `POST /move/stop` à la sandbox si un mouvement du bras a été commandé, sans
attendre que le fil de la mission ait fini sa requête en cours.
"""
from __future__ import annotations

import threading
from typing import Any, Callable


class Cancelled(BaseException):
    """L'opérateur a demandé l'arrêt de l'exécution : à ne rattraper que là où l'exécution se termine."""


class CancelToken:
    def __init__(self) -> None:
        self._event = threading.Event()
        self._lock = threading.Lock()
        self._callbacks: list[Callable[[], Any]] = []
        self.halt: list[Any] = []  # ce qu'ont rendu les fonctions d'arrêt (arrêt du bras envoyé ou non, etc.)

    @property
    def cancelled(self) -> bool:
        return self._event.is_set()

    def cancel(self) -> bool:
        """Demande l'arrêt. Rend True au premier appel seulement : les clics répétés ne relancent rien."""
        with self._lock:
            if self._event.is_set():
                return False
            self._event.set()
            callbacks, self._callbacks = self._callbacks, []
        for fn in callbacks:
            try:
                self.halt.append(fn())
            except Exception as e:  # un arrêt du bras qui échoue est signalé, il ne bloque pas l'annulation
                self.halt.append({"error": f"{type(e).__name__}: {e}"})
        return True

    def on_cancel(self, fn: Callable[[], Any]) -> None:
        """fn sera appelée une fois à l'arrêt (tout de suite si l'arrêt est déjà demandé)."""
        with self._lock:
            if not self._event.is_set():
                self._callbacks.append(fn)
                return
        try:
            self.halt.append(fn())
        except Exception as e:
            self.halt.append({"error": f"{type(e).__name__}: {e}"})

    def check(self) -> None:
        if self._event.is_set():
            raise Cancelled()

    def sleep(self, seconds: float) -> None:
        """time.sleep interrompu dès la demande d'arrêt."""
        if self._event.wait(max(0.0, seconds)):
            raise Cancelled()
