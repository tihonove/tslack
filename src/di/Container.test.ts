import { expect, test } from "vitest";

import { Container, type ContainerModule, token } from "./Container.ts";

const NameDIToken = token<string>("Name");
const GreeterDIToken = token<Greeter>("Greeter");

class Greeter {
    public static dependencies = [NameDIToken] as const;
    public readonly text: string;

    public constructor(name: string) {
        this.text = `hello ${name}`;
    }
}

test("creates a service once, with its dependencies", () => {
    const container = new Container().bind(GreeterDIToken, Greeter).bind(NameDIToken, () => "ada");

    expect(container.get(GreeterDIToken).text).toBe("hello ada");
    expect(container.get(GreeterDIToken)).toBe(container.get(GreeterDIToken));
});

test("a later binding replaces an earlier one", () => {
    const container = new Container()
        .bind(GreeterDIToken, Greeter)
        .bind(NameDIToken, () => "ada")
        .bind(NameDIToken, () => "grace");

    expect(container.get(GreeterDIToken).text).toBe("hello grace");
});

test("a module gets the container and its context", () => {
    const names: ContainerModule<{ name: string }> = (container, { name }) => {
        container.bind(NameDIToken, () => name);
    };

    expect(new Container().use(names, { name: "grace" }).get(NameDIToken)).toBe("grace");
});

test("names the token that has no binding", () => {
    expect(() => new Container().get(NameDIToken)).toThrow('No binding for "Name"');
});

test("reports a dependency cycle with its path and stays usable", () => {
    const first = token<unknown>("First");
    const second = token<unknown>("Second");
    const container = new Container();
    container.bind(first, () => container.get(second)).bind(second, () => container.get(first));

    expect(() => container.get(first)).toThrow("Circular dependency detected: First → Second → First");

    container.bind(second, () => "ok");
    expect(container.get(first)).toBe("ok");
});
