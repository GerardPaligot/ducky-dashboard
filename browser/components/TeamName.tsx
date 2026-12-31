// The name of a team in a form. Two teams never have the same one.
export const TeamName = ({
  name,
  problem,
  onChange,
}: {
  name: string;
  problem?: string;
  onChange: (name: string) => void;
}) => (
  <>
    <label>
      Name of the team
      <input
        value={name}
        maxLength={60}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
    {problem && <small role="alert">{problem}</small>}
  </>
);
