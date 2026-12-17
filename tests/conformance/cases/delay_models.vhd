-- @top tb
-- @why inertial delay rejects short pulses, reject ... inertial sets the limit, transport keeps every pulse
entity tb is end;
architecture sim of tb is
  signal x, y_inertial, y_reject, y_transport : bit;
begin
  x <= '1' after 10 ns, '0' after 12 ns,      -- 2 ns pulse
       '1' after 30 ns, '0' after 36 ns,      -- 6 ns pulse
       '1' after 50 ns, '0' after 60 ns;      -- 10 ns pulse
  y_inertial <= x after 5 ns;
  y_reject <= reject 3 ns inertial x after 8 ns;
  y_transport <= transport x after 5 ns;
  process (y_inertial, y_reject, y_transport) begin
    report "inertial " & bit'image(y_inertial) & " reject " & bit'image(y_reject) & " transport " & bit'image(y_transport);
  end process;
end;
