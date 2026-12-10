# -*- coding: utf-8 -*-
"""requests 兼容层的异常类型（蜘蛛只会 `except Exception` / `requests.exceptions.*`）。"""


class RequestException(Exception):
    def __init__(self, *args, response=None):
        super().__init__(*args)
        self.response = response


class HTTPError(RequestException):
    pass


class ConnectionError(RequestException):
    pass


class Timeout(RequestException):
    pass
