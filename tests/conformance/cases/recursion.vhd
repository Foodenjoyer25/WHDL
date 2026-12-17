-- @top tb
-- @why recursive functions (Fibonacci, Ackermann, a recursive bit reversal, 1000 nested calls); the stack limit itself is
-- @why tested in tests/node and tests/web (about 2,000 nested calls in a browser worker)
library ieee; use ieee.std_logic_1164.all;
entity tb is end;
architecture sim of tb is
  function fib(n : natural) return natural is
  begin
    if n < 2 then return n; end if;
    return fib(n - 1) + fib(n - 2);
  end;
  function ack(m, n : natural) return natural is
  begin
    if m = 0 then return n + 1;
    elsif n = 0 then return ack(m - 1, 1);
    else return ack(m - 1, ack(m, n - 1));
    end if;
  end;
  function rev(v : std_logic_vector) return std_logic_vector is
    alias x : std_logic_vector(v'length - 1 downto 0) is v;
  begin
    if x'length <= 1 then return x; end if;
    return rev(x(x'right downto x'right)) & rev(x(x'left downto x'right + 1));
  end;
  function depth(n : natural) return natural is
  begin
    if n = 0 then return 0; end if;
    return 1 + depth(n - 1);
  end;
begin
  process begin
    report "fib(20) = " & integer'image(fib(20));
    report "ack(2, 3) = " & integer'image(ack(2, 3));
    report "rev(1100101) = " & to_string(rev("1100101"));
    report "depth(1000) = " & integer'image(depth(1000));
    wait;
  end process;
end;
